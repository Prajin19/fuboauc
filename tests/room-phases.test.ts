import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import { NextRequest } from 'next/server';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../src/lib/prisma';
import { initSocketServer, waitForDatabase } from '../src/server/socket';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { driveRoomPhase, phaseTimings, startAuctionNow, stepSimulation, stopRoomPhaseTimer } from '../src/server/socket/phase-driver';
import { arrivalTimings } from '../src/server/socket/arrival-barrier';
import { replayDurationMs } from '../src/modules/simulation/replay-playback';
import { evaluateAuctionVotes, refreshLobby } from '../src/server/socket/auction-votes';
import { TradingSkipStatus, tradingVoteTimings } from '../src/server/socket/trading-votes';
import { placeBid } from '../src/modules/auction/bidding.service';
import { leaveTeam } from '../src/modules/teams/service';
import { PATCH as roomRoute } from '../src/app/api/rooms/[code]/route';
import { POST as createTeamRoute } from '../src/app/api/rooms/[code]/teams/route';
import {
  advanceRoomPhase,
  AUCTION_START_SECONDS,
  getRoomPhase,
  SQUAD_SUBMISSION_MINUTES,
} from '../src/modules/rooms/room-phase.service';
import {
  ELEVENS_ARE_LOCKED_BY_TEAMS,
  lockEleven,
  saveLineupDraft,
  SUBMISSION_DEADLINE_PASSED,
} from '../src/modules/lineup/lineup.service';
import {
  createTradeProposal,
  getTradeOfferById,
  rejectTradeOffer,
  withdrawTradeOffer,
} from '../src/modules/trading/trade-offer.service';
import { acceptTradeOffer } from '../src/modules/trading/trade-execution.service';
import { createCounterOffer } from '../src/modules/trading/trade-negotiation.service';
import { TRADING_IS_AUTOMATIC } from '../src/modules/trading/trading-window.service';
import {
  advanceAuction,
  AUCTION_ENDS_ON_ITS_OWN,
  AUCTION_STARTS_ON_ITS_OWN,
  AuctionStateError,
  endAuction,
  finalizeCurrentLot,
  getAuctionSnapshot,
  pauseAuction,
  resumeAuction,
} from '../src/modules/auction/auction-state.service';
import { FORMATIONS_MAP, isSlotCompatible } from '../src/modules/lineup/formation.service';
import { TOURNAMENT_IS_AUTOMATIC } from '../src/modules/tournament/tournament-lifecycle.service';
import { updateRoomStatus } from '../src/modules/rooms/service';
import { GET as phaseRoute } from '../src/app/api/rooms/[code]/phase/route';
import { GET as tournamentRoute } from '../src/app/api/rooms/[code]/tournament/route';
import { GET as squadRoute } from '../src/app/api/rooms/[code]/teams/[teamId]/squad/route';
import { POST as offersRoute } from '../src/app/api/rooms/[code]/trading/offers/route';
import { POST as lineupRoute, PUT as lineupDraftRoute } from '../src/app/api/rooms/[code]/teams/[teamId]/lineup/route';
import { POST as windowRoute } from '../src/app/api/rooms/[code]/trading/window/route';
import { POST as resumeUnsoldRoute } from '../src/app/api/rooms/[code]/auction/resume-unsold/route';
import { POST as nextLotRoute } from '../src/app/api/rooms/[code]/auction/next/route';
import { POST as initializeRoute } from '../src/app/api/rooms/[code]/tournament/initialize/route';
import { POST as simulateRoute } from '../src/app/api/rooms/[code]/tournament/simulate/route';
import { POST as autoLockRoute } from '../src/app/api/rooms/[code]/tournament/auto-lock/route';
import { POST as adminLockRoute } from '../src/app/api/rooms/[code]/teams/[teamId]/lineup/lock/route';
import { POST as endAuctionRoute } from '../src/app/api/rooms/[code]/auction/end/route';
import { POST as startAuctionRoute } from '../src/app/api/rooms/[code]/auction/start/route';
import { issueSessionToken } from './setup/session-token';
import { createAuctionFixture } from './setup/auction-fixture';
import {
  AcquisitionType,
  AuctionEventType,
  AuctionStatus,
  Formation,
  LineupStatus,
  LotStatus,
  MatchStatus,
  Player,
  RoomStatus,
  TournamentFormat,
  TournamentStatus,
  TradeStatus,
  TradingWindowStatus,
  User,
} from '@prisma/client';

/**
 * Automatic room phases: LOBBY -> AUCTION -> TRADING -> SQUAD_SUBMISSION -> SIMULATION -> DONE,
 * driven by the server (no admin action, phases only move forward), plus the team votes that
 * end the auction or skip a player, trading that nobody controls by hand, Lock Eleven, the
 * match-by-match reveal with the winner last, and the trade selection data the trading page
 * uses. Test DB only.
 */

const fx = createAuctionFixture('ph');
const roomIds: string[] = [];
const userIds: string[] = [];
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
let seq = 0;

let httpServer: HttpServer;
let io: SocketIOServer;
let port: number;
const sockets: ClientSocketType[] = [];

let catalog: Player[] = [];

beforeAll(async () => {
  const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
  expect(db[0].current_database).toBe('fuboauc_test');
  // No automatic match loop unless a test asks for one. Each match's result is saved as soon as
  // it kicks off (no replay time): a test of the replay pacing sets replayScale itself.
  phaseTimings.simulationIntervalMs = 60_000;
  phaseTimings.replayScale = 0;

  catalog = await prisma.player.findMany({ orderBy: [{ overallRating: 'desc' }, { id: 'asc' }] });

  httpServer = createServer();
  io = initSocketServer(httpServer);
  await new Promise<void>((resolve) =>
    httpServer.listen(0, () => {
      const addr = httpServer.address();
      port = typeof addr === 'object' && addr ? addr.port : 4398;
      resolve();
    })
  );
}, 60_000);

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  for (const r of [...roomIds, ...fx.roomIds]) {
    stopRoomPhaseTimer(r);
    stopLotTimer(r);
  }
  await new Promise((r) => setTimeout(r, 300)); // let in-flight steps finish
  await new Promise<void>((resolve) => io.close(() => resolve()));
  httpServer.close();

  for (const roomId of [...roomIds, ...fx.roomIds]) {
    const tIds = (await prisma.tournament.findMany({ where: { roomId }, select: { id: true } })).map((t) => t.id);
    await prisma.matchEvent.deleteMany({ where: { match: { tournamentId: { in: tIds } } } });
    await prisma.matchStatistics.deleteMany({ where: { match: { tournamentId: { in: tIds } } } });
    await prisma.match.deleteMany({ where: { tournamentId: { in: tIds } } });
    await prisma.tournament.deleteMany({ where: { id: { in: tIds } } });
    await prisma.tradePlayerTransfer.deleteMany({ where: { transaction: { roomId } } });
    await prisma.tradeTransaction.deleteMany({ where: { roomId } });
    await prisma.tradeOfferPlayer.deleteMany({ where: { tradeOffer: { roomId } } });
    await prisma.tradeOfferVersion.deleteMany({ where: { tradeOffer: { roomId } } });
    await prisma.tradeOffer.deleteMany({ where: { roomId } });
    await prisma.tradingWindow.deleteMany({ where: { roomId } });
    await prisma.finalLineupPlayer.deleteMany({ where: { lineup: { team: { roomId } } } });
    await prisma.finalLineup.deleteMany({ where: { team: { roomId } } });
  }
  for (const roomId of roomIds) {
    await prisma.auctionEvent.deleteMany({ where: { roomId } });
    await prisma.squad.deleteMany({ where: { team: { roomId } } });
    await prisma.teamMember.deleteMany({ where: { team: { roomId } } });
    await prisma.team.deleteMany({ where: { roomId } });
    await prisma.roomMembership.deleteMany({ where: { roomId } });
    await prisma.roomSettings.deleteMany({ where: { roomId } });
    await prisma.room.deleteMany({ where: { id: roomId } });
  }
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await fx.cleanup();
}, 120_000);

// ------------------------------------------------------------------------------- helpers

async function rawUser(tag: string): Promise<User> {
  seq++;
  const u = await prisma.user.create({
    data: {
      email: `phs_${tag}_${seq}_${stamp}@fixture.test`,
      username: `phs${tag}${seq}${stamp}`.slice(0, 20),
      passwordHash: 'x',
    },
  });
  userIds.push(u.id);
  return u;
}

function tokenFor(u: User) {
  return issueSessionToken({ userId: u.id, email: u.email, username: u.username, role: u.role });
}

/** Can keep goal: rated above 40 there (some outfield players can). */
const isKeeper = (p: Player) => p.ratingGK > 40;

/** A legal 4-3-3 from players not in `used` (players are unique within a room). */
function pickEleven(used: Set<string>) {
  return FORMATIONS_MAP[Formation.F_433].slots.map((s) => {
    const pool = catalog.filter((p) => !used.has(p.id) && isSlotCompatible(s, p));
    const pick = pool.find((p) => p.primaryPosition === s.assignedPosition) ?? pool[0];
    used.add(pick.id);
    return { slotId: s.slotId, playerId: pick.id };
  });
}

function pickOutfield(n: number, used: Set<string>) {
  const picks = catalog.filter((p) => !used.has(p.id) && !isKeeper(p)).slice(0, n);
  for (const p of picks) used.add(p.id);
  return picks.map((p) => p.id);
}

type SquadKind = 'eleven' | 'fifteen' | 'noKeeper';

interface PhaseTeam {
  id: string;
  captain: User;
  /** A legal 4-3-3 for this squad (empty for noKeeper). */
  assignments: Array<{ slotId: string; playerId: string }>;
  /** Players outside that eleven. */
  extras: string[];
}

/** A room whose auction has just ended (room TRADING, AUCTION_COMPLETED event), one team per entry. */
async function postAuctionRoom(
  kinds: SquadKind[],
  opts: { tradingDurationMinutes?: number; format?: TournamentFormat } = {}
) {
  const admin = await rawUser('ad');
  const room = await prisma.room.create({
    data: {
      code: `P${stamp.slice(-5)}${seq}`.slice(0, 10),
      name: `Phases ${seq}`,
      adminId: admin.id,
      status: RoomStatus.TRADING,
      maxTeams: 20,
      settings: {
        create: {
          tournamentFormat: opts.format ?? TournamentFormat.KNOCKOUT,
          tradingDurationMinutes: opts.tradingDurationMinutes ?? 15,
          squadSize: 15,
        },
      },
      members: { create: [{ userId: admin.id, role: 'ADMIN' }] },
    },
  });
  roomIds.push(room.id);
  await prisma.auctionEvent.create({
    data: {
      roomId: room.id,
      type: AuctionEventType.AUCTION_COMPLETED,
      details: { completedAt: new Date().toISOString() },
    },
  });

  const teams: PhaseTeam[] = [];
  const used = new Set<string>();
  for (let i = 0; i < kinds.length; i++) {
    const captain = await rawUser(`c${i}`);
    await prisma.roomMembership.create({ data: { roomId: room.id, userId: captain.id, role: 'MEMBER' } });
    const team = await prisma.team.create({
      data: {
        roomId: room.id,
        name: `Phase ${i + 1} ${stamp}`,
        captainId: captain.id,
        purse: 10,
        members: { create: [{ userId: captain.id, role: 'CAPTAIN' }] },
      },
    });
    const assignments = kinds[i] === 'noKeeper' ? [] : pickEleven(used);
    const extras = kinds[i] === 'fifteen' ? pickOutfield(4, used) : kinds[i] === 'noKeeper' ? pickOutfield(11, used) : [];
    const owned = [...assignments.map((a) => a.playerId), ...extras];
    await prisma.squad.createMany({
      data: owned.map((playerId) => ({ teamId: team.id, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
    });
    teams.push({ id: team.id, captain, assignments, extras });
  }
  return { roomId: room.id, code: room.code, admin, teams };
}

/** The captain locks the team's legal 4-3-3. */
function lock(t: PhaseTeam) {
  return lockEleven({ userId: t.captain.id, teamId: t.id, formation: Formation.F_433, assignments: t.assignments });
}

/** Trading opened by the phase machine, then its timer run out (squad submission begins). */
async function toSquadSubmission(roomId: string) {
  await advanceRoomPhase(roomId);
  await prisma.tradingWindow.update({ where: { roomId }, data: { closesAt: new Date(Date.now() - 1000) } });
  const res = await advanceRoomPhase(roomId);
  expect(res.state.phase).toBe('SQUAD_SUBMISSION');
}

function request(path: string, token: string, method = 'GET', body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { cookie: `arena_token=${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

async function connect(token: string) {
  const client = ClientSocket(`http://localhost:${port}`, {
    path: '/api/socket',
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    auth: { token },
  });
  sockets.push(client);
  await new Promise<void>((resolve, reject) => {
    client.on('connect', () => resolve());
    client.on('connect_error', reject);
  });
  return client;
}

/** Resolves with the first `event` matching `match` (register before triggering it). */
function waitFor<T = any>(socket: ClientSocketType, event: string, match: (data: T) => boolean = () => true, ms = 15_000) {
  return new Promise<T>((resolve, reject) => {
    const handler = (data: T) => {
      if (!match(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, ms);
    socket.on(event, handler);
  });
}

// ------------------------------------------------------------------------------- phases

describe('phase state', () => {
  it('follows the stored state', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    // The auction has just ended and trading is about to open.
    expect(await getRoomPhase(r.roomId)).toMatchObject({ phase: 'TRADING', phaseEndsAt: null });
    const phaseOf = async (status: RoomStatus) => {
      await prisma.room.update({ where: { id: r.roomId }, data: { status } });
      return (await getRoomPhase(r.roomId)).phase;
    };
    expect(await phaseOf(RoomStatus.WAITING)).toBe('LOBBY');
    expect(await phaseOf(RoomStatus.AUCTION_ACTIVE)).toBe('AUCTION');
    expect(await phaseOf(RoomStatus.TOURNAMENT)).toBe('SIMULATION');
    expect(await phaseOf(RoomStatus.COMPLETED)).toBe('DONE');
  });

  it('GET /phase answers members only', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    const member = await (await phaseRoute(request(`/api/rooms/${r.code}/phase`, await tokenFor(r.teams[0].captain)), { params: { code: r.code } })).json();
    expect(member).toMatchObject({ success: true, phase: { roomId: r.roomId, phase: 'TRADING' } });
    const outsider = await rawUser('out');
    const res = await phaseRoute(request(`/api/rooms/${r.code}/phase`, await tokenFor(outsider)), { params: { code: r.code } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('AUCTION -> TRADING -> SQUAD_SUBMISSION -> SIMULATION without the admin', () => {
  it('trading opens by itself exactly once, timed by the room trading duration', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven'], { tradingDurationMinutes: 7 });
    const results = await Promise.all([advanceRoomPhase(r.roomId), advanceRoomPhase(r.roomId), advanceRoomPhase(r.roomId)]);
    // (The server's start-up pass may have opened it first; either way it opens once.)
    expect(results.filter((x) => x.entered.includes('TRADING')).length).toBeLessThanOrEqual(1);

    const w = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: r.roomId } });
    expect(w.status).toBe(TradingWindowStatus.OPEN);
    expect(w.version).toBe(2); // created once, opened once
    expect(w.closesAt!.getTime() - w.openedAt!.getTime()).toBe(7 * 60_000);
    expect(await getRoomPhase(r.roomId)).toMatchObject({ phase: 'TRADING', phaseEndsAt: w.closesAt!.toISOString() });

    const again = await advanceRoomPhase(r.roomId);
    expect(again.entered).toEqual([]);
    expect((await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: r.roomId } })).closesAt).toEqual(w.closesAt);
  });

  it('trading closes on its timer, open offers expire, and squad submission gets its own deadline', async () => {
    const r = await postAuctionRoom(['fifteen', 'fifteen']);
    const [a, b] = r.teams;
    await advanceRoomPhase(r.roomId);
    const offer = await createTradeProposal(a.captain.id, r.roomId, a.id, {
      receiverTeamId: b.id,
      offeredPlayerIds: [a.extras[0]],
      requestedPlayerIds: [b.extras[0]],
    });

    // Not yet: nothing happens.
    expect((await advanceRoomPhase(r.roomId)).entered).toEqual([]);

    await prisma.tradingWindow.update({ where: { roomId: r.roomId }, data: { closesAt: new Date(Date.now() - 1000) } });
    const res = await advanceRoomPhase(r.roomId);
    expect(res.entered).toEqual(['SQUAD_SUBMISSION']);
    const w = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: r.roomId } });
    expect(w.status).toBe(TradingWindowStatus.CLOSED);
    expect((await prisma.tradeOffer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe('EXPIRED');

    const state = await getRoomPhase(r.roomId);
    expect(state.phase).toBe('SQUAD_SUBMISSION');
    expect(Date.parse(state.phaseEndsAt!) - w.closesAt!.getTime()).toBe(SQUAD_SUBMISSION_MINUTES * 60_000);
    // Not every team has locked and there is time left: it waits.
    expect((await advanceRoomPhase(r.roomId)).entered).toEqual([]);
  });

  it('the last team to lock its eleven starts the tournament (lineup route), once', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    await lock(r.teams[0]);
    await lock(r.teams[1]);
    expect((await advanceRoomPhase(r.roomId)).entered).toEqual([]);

    const last = r.teams[2];
    const res = await lineupRoute(
      request(`/api/rooms/${r.code}/teams/${last.id}/lineup`, await tokenFor(last.captain), 'POST', {
        formation: Formation.F_433,
        assignments: last.assignments,
      }),
      { params: { code: r.code, teamId: last.id } }
    );
    expect((await res.json()).success).toBe(true);
    stopRoomPhaseTimer(r.roomId);

    expect((await getRoomPhase(r.roomId)).phase).toBe('SIMULATION');
    expect((await prisma.room.findUniqueOrThrow({ where: { id: r.roomId } })).status).toBe(RoomStatus.TOURNAMENT);
    const lineups = await prisma.finalLineup.findMany({ where: { team: { roomId: r.roomId } } });
    expect(lineups.map((l) => l.status)).toEqual([LineupStatus.LOCKED, LineupStatus.LOCKED, LineupStatus.LOCKED]);
    // Repeated drives do not start a second tournament.
    await Promise.all([advanceRoomPhase(r.roomId), advanceRoomPhase(r.roomId)]);
    expect(await prisma.tournament.count({ where: { roomId: r.roomId } })).toBe(1);
  }, 60_000);

  it('at the deadline, teams that have not locked get their best eleven locked; a team that cannot field one sits out', async () => {
    const r = await postAuctionRoom(['eleven', 'fifteen', 'noKeeper']);
    const [ready, late, broken] = r.teams;
    await toSquadSubmission(r.roomId);
    await lock(ready);
    // The late team only saved a draft (ten players): it is not used.
    await saveLineupDraft({
      userId: late.captain.id,
      teamId: late.id,
      formation: Formation.F_433,
      assignments: late.assignments.slice(0, 10),
    });
    // The submission deadline has passed.
    await prisma.tradingWindow.update({
      where: { roomId: r.roomId },
      data: { closesAt: new Date(Date.now() - SQUAD_SUBMISSION_MINUTES * 60_000 - 1000) },
    });

    const res = await advanceRoomPhase(r.roomId);
    expect(res.entered).toContain('SIMULATION');

    const lateLineup = await prisma.finalLineup.findUniqueOrThrow({ where: { teamId: late.id }, include: { players: true } });
    expect(lateLineup).toMatchObject({ status: LineupStatus.LOCKED, isValid: true });
    expect(lateLineup.lockedAt).not.toBeNull();
    expect(lateLineup.players).toHaveLength(11);
    const lateSquad = new Set(
      (await prisma.squad.findMany({ where: { teamId: late.id } })).map((s) => s.playerId)
    );
    expect(lateLineup.players.every((p) => lateSquad.has(p.playerId))).toBe(true);
    expect(await prisma.finalLineup.findUnique({ where: { teamId: broken.id } })).toBeNull();

    const matches = await prisma.match.findMany({ where: { tournament: { roomId: r.roomId } } });
    expect(matches.length).toBeGreaterThan(0);
    for (const m of matches) {
      expect([ready.id, late.id]).toContain(m.homeTeamId);
      expect([ready.id, late.id]).toContain(m.awayTeamId);
    }
  }, 60_000);

  it('once the submission deadline has passed, no eleven can be saved or locked, even before the timer moves the room on', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    const [a] = r.teams;
    await toSquadSubmission(r.roomId);
    const eleven = { userId: a.captain.id, teamId: a.id, formation: Formation.F_433, assignments: a.assignments };
    await saveLineupDraft(eleven);
    // The deadline passes; the phase timer has not run yet, so the room is still in SQUAD_SUBMISSION.
    await prisma.tradingWindow.update({
      where: { roomId: r.roomId },
      data: { closesAt: new Date(Date.now() - SQUAD_SUBMISSION_MINUTES * 60_000 - 1000) },
    });

    await expect(saveLineupDraft(eleven)).rejects.toThrow(SUBMISSION_DEADLINE_PASSED);
    await expect(lockEleven(eleven)).rejects.toThrow(SUBMISSION_DEADLINE_PASSED);
    const lineup = await prisma.finalLineup.findUniqueOrThrow({ where: { teamId: a.id } });
    expect(lineup.status).not.toBe(LineupStatus.LOCKED);
    expect(lineup.lockedAt).toBeNull();
  }, 60_000);

  it('the admin cannot start the tournament by hand (socket or route); it still starts by itself', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    await lock(r.teams[0]);
    const token = await tokenFor(r.admin);

    const admin = await connect(token);
    const refused = waitFor<{ message: string }>(admin, 'tournament:error');
    admin.emit('tournament:initialize', { roomCode: r.code });
    expect((await refused).message).toMatch(/starts automatically when squad submission ends/);

    const res = await initializeRoute(request(`/api/rooms/${r.code}/tournament/initialize`, token, 'POST'), {
      params: { code: r.code },
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/starts automatically when squad submission ends/);

    // Nothing started: still squad submission and no tournament.
    expect((await getRoomPhase(r.roomId)).phase).toBe('SQUAD_SUBMISSION');
    expect(await prisma.tournament.count({ where: { roomId: r.roomId } })).toBe(0);
    // Once the other team locks, the server starts it.
    await lock(r.teams[1]);
    expect((await advanceRoomPhase(r.roomId)).entered).toContain('SIMULATION');
    expect(await prisma.tournament.count({ where: { roomId: r.roomId } })).toBe(1);
  }, 60_000);

  it('at the deadline, with fewer than two teams able to field a legal eleven, the room finishes without a tournament, once', async () => {
    const r = await postAuctionRoom(['eleven', 'noKeeper', 'noKeeper']);
    await toSquadSubmission(r.roomId);
    await prisma.tradingWindow.update({
      where: { roomId: r.roomId },
      data: { closesAt: new Date(Date.now() - SQUAD_SUBMISSION_MINUTES * 60_000 - 1000) },
    });

    const results = await Promise.all([advanceRoomPhase(r.roomId), advanceRoomPhase(r.roomId)]);
    expect(results.flatMap((x) => x.entered)).toEqual(['DONE']);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: r.roomId } })).status).toBe(RoomStatus.COMPLETED);
    expect(await prisma.tournament.count({ where: { roomId: r.roomId } })).toBe(0);
    expect((await getRoomPhase(r.roomId)).phase).toBe('DONE');
    // The one team that could play still had its best eleven locked at the deadline.
    expect((await prisma.finalLineup.findUniqueOrThrow({ where: { teamId: r.teams[0].id } })).status).toBe(LineupStatus.LOCKED);
    expect((await advanceRoomPhase(r.roomId)).entered).toEqual([]);
  }, 60_000);
});

describe('SIMULATION: results one by one, the winner last (d)', () => {
  it('plays match by match in order; every team sees each result, the winner is announced after the last one', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven', 'eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    for (const t of r.teams) await lock(t);
    expect((await advanceRoomPhase(r.roomId)).state.phase).toBe('SIMULATION');

    const [c1, c2] = await Promise.all([connect(await tokenFor(r.teams[0].captain)), connect(await tokenFor(r.teams[1].captain))]);
    for (const c of [c1, c2]) {
      const snap = waitFor(c, 'tournament:snapshot');
      c.emit('tournament:join-room', { roomCode: r.code });
      await snap;
    }
    const seen: Record<string, string[]> = { c1: [], c2: [] };
    const log: Array<{ event: string; at: number; data: any }> = [];
    c1.on('tournament:match-simulated', (d: any) => {
      seen.c1.push(d.match.id);
      log.push({ event: 'match', at: Date.now(), data: d });
    });
    c1.on('tournament:completed', (d: any) => log.push({ event: 'winner', at: Date.now(), data: d }));
    c2.on('tournament:match-simulated', (d: any) => seen.c2.push(d.match.id));
    const done1 = waitFor(c1, 'tournament:completed', () => true, 60_000);
    const done2 = waitFor(c2, 'tournament:completed', () => true, 60_000);
    const phaseDone = waitFor<any>(c1, 'room:phase', (s) => s.phase === 'DONE', 60_000);
    const firstMatch = waitFor(c1, 'tournament:match-simulated');

    // The joins above resumed the match loop at the long test interval: start it over, faster.
    stopRoomPhaseTimer(r.roomId);
    phaseTimings.simulationIntervalMs = 150;
    try {
      await driveRoomPhase(io, r.roomId);

      // A team that connects in the middle gets the matches played so far.
      await firstMatch;
      const c3 = await connect(await tokenFor(r.teams[2].captain));
      const lateSnap = waitFor<any>(c3, 'tournament:snapshot');
      c3.emit('tournament:join-room', { roomCode: r.code });
      const snap = await lateSnap;
      expect(snap.matches.filter((m: any) => m.status === MatchStatus.SIMULATED).length).toBeGreaterThanOrEqual(1);
      // No spoilers: a match not played yet has no result, and there is no champion yet.
      for (const m of snap.matches.filter((x: any) => x.status === MatchStatus.SCHEDULED)) {
        expect(m.events).toHaveLength(0);
        expect([m.homeScore, m.awayScore]).toEqual([0, 0]);
      }
      expect(snap.championTeamId ?? null).toBeNull();

      await Promise.all([done1, done2, phaseDone]);
    } finally {
      phaseTimings.simulationIntervalMs = 60_000;
    }

    const t = await prisma.tournament.findFirstOrThrow({ where: { roomId: r.roomId }, include: { matches: true } });
    expect(t.status).toBe(TournamentStatus.COMPLETED);
    expect(t.matches).toHaveLength(3); // 4-team knockout: two semi-finals and the final
    expect(seen.c1).toHaveLength(3);
    expect(seen.c2).toEqual(seen.c1);

    // In play order (round, then match), each result shown before the next is played...
    const played = log.filter((e) => e.event === 'match').map((e) => e.data.match);
    const order = [...played].sort((a, b) => a.roundNumber - b.roundNumber || a.matchOrder - b.matchOrder);
    expect(played.map((m) => m.id)).toEqual(order.map((m) => m.id));
    // ...and no result carries the winner: every snapshot sent with a match is still in progress.
    for (const e of log.filter((x) => x.event === 'match')) {
      expect(e.data.snapshot.status).not.toBe(TournamentStatus.COMPLETED);
      expect(e.data.snapshot.championTeamId ?? null).toBeNull();
    }
    // The winner comes last, one interval after the final result.
    expect(log[log.length - 1].event).toBe('winner');
    expect(log.filter((e) => e.event === 'winner')).toHaveLength(1);
    const winner = log[log.length - 1];
    const lastMatch = log[log.length - 2];
    expect(lastMatch.event).toBe('match');
    expect(winner.at - lastMatch.at).toBeGreaterThanOrEqual(100);
    expect(winner.data.championTeamId).toBe(t.championTeamId);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: r.roomId } })).status).toBe(RoomStatus.COMPLETED);
    expect((await getRoomPhase(r.roomId)).phase).toBe('DONE');
  }, 90_000);

  it('shows each match live first: kick-off sends the replay, the result is saved only after the replay time', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    for (const t of r.teams) await lock(t);
    expect((await advanceRoomPhase(r.roomId)).state.phase).toBe('SIMULATION');

    const c = await connect(await tokenFor(r.teams[0].captain));
    const joined = waitFor(c, 'tournament:snapshot');
    c.emit('tournament:join-room', { roomCode: r.code });
    await joined;
    const started = waitFor<any>(c, 'tournament:match-started', () => true, 30_000);
    const simulated = waitFor<any>(c, 'tournament:match-simulated', () => true, 30_000);
    const done = waitFor<any>(c, 'room:phase', (s) => s.phase === 'DONE', 30_000);

    // The join above armed the loop at the long test interval: start it over, with a short replay.
    stopRoomPhaseTimer(r.roomId);
    const scale = 0.05; // a ~41 s replay plays in ~2 s
    phaseTimings.simulationIntervalMs = 150;
    phaseTimings.replayScale = scale;
    try {
      await driveRoomPhase(io, r.roomId);
      const { live } = await started;
      const kickedOffAt = Date.now();
      expect(live.replay.entries.length).toBeGreaterThan(30);
      expect(live.elapsedMs).toBeLessThan(1000);

      // While it plays the result is not saved, and a page loaded now gets the live match.
      expect((await prisma.match.findUniqueOrThrow({ where: { id: live.matchId } })).status).toBe(MatchStatus.SCHEDULED);
      const res = await tournamentRoute(request(`/api/rooms/${r.code}/tournament`, await tokenFor(r.teams[1].captain)), {
        params: { code: r.code },
      });
      const during = await res.json();
      expect(during.live.matchId).toBe(live.matchId);
      expect(during.live.elapsedMs).toBeGreaterThanOrEqual(0);

      // Full time: saved with the replay's score, after the replay has played.
      const { match } = await simulated;
      expect(match.id).toBe(live.matchId);
      expect(Date.now() - kickedOffAt).toBeGreaterThanOrEqual(replayDurationMs(live.replay) * scale - 300);
      expect([match.homeScore, match.awayScore]).toEqual(live.replay.score);
      const stored = await prisma.matchReplay.findUniqueOrThrow({ where: { matchId: live.matchId } });
      expect((stored.data as { seed: string }).seed).toBe(live.replay.seed);
      await done;
    } finally {
      phaseTimings.simulationIntervalMs = 60_000;
      phaseTimings.replayScale = 0;
    }
  }, 60_000);

  it('starts by itself when the last team locks before the squad deadline (deadline timer armed)', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    // As on a running server: the driver has armed the squad-submission deadline.
    await driveRoomPhase(io, r.roomId);
    await lock(r.teams[0]);

    const c = await connect(await tokenFor(r.teams[1].captain));
    const joined = waitFor(c, 'tournament:snapshot');
    c.emit('tournament:join-room', { roomCode: r.code });
    await joined;
    const played = waitFor(c, 'tournament:match-simulated', () => true, 30_000);
    const done = waitFor<any>(c, 'room:phase', (s) => s.phase === 'DONE', 30_000);

    phaseTimings.simulationIntervalMs = 150;
    try {
      // The last Lock Eleven goes through the lineup route, which drives the phase.
      const res = await lineupRoute(
        request(`/api/rooms/${r.code}/teams/${r.teams[1].id}/lineup`, await tokenFor(r.teams[1].captain), 'POST', {
          formation: Formation.F_433,
          assignments: r.teams[1].assignments,
        }),
        { params: { code: r.code, teamId: r.teams[1].id } }
      );
      expect(res.status).toBe(200);
      await played;
      await done;
    } finally {
      phaseTimings.simulationIntervalMs = 60_000;
    }
    const t = await prisma.tournament.findFirstOrThrow({ where: { roomId: r.roomId }, include: { matches: true } });
    expect(t.status).toBe(TournamentStatus.COMPLETED);
    expect(t.matches.length).toBeGreaterThan(0);
    expect(t.matches.every((m) => m.status === MatchStatus.SIMULATED)).toBe(true);
  }, 60_000);

  it('a second step while a match is live (a timer and a request racing) still sends its result once', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven', 'eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    for (const t of r.teams) await lock(t);
    expect((await advanceRoomPhase(r.roomId)).state.phase).toBe('SIMULATION');
    const c1 = await connect(await tokenFor(r.teams[0].captain));
    const snap = waitFor(c1, 'tournament:snapshot');
    c1.emit('tournament:join-room', { roomCode: r.code });
    await snap;
    // The join resumed the loop at the long test interval: only the two steps below run.
    stopRoomPhaseTimer(r.roomId);
    const results: string[] = [];
    c1.on('tournament:match-simulated', (d: any) => results.push(d.match.id));
    const first = waitFor<any>(c1, 'tournament:match-simulated');

    // The second step runs while the first match is live: kicked off, its result not saved yet.
    await Promise.all([stepSimulation(io, r.roomId), stepSimulation(io, r.roomId)]);
    const { match } = await first;
    // Every full time queued by then runs before this pass; then give its events time to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await driveRoomPhase(io, r.roomId);
    await new Promise((resolve) => setTimeout(resolve, 500));
    stopRoomPhaseTimer(r.roomId);

    expect(results).toEqual([match.id]);
    const saved = await prisma.match.findMany({ where: { tournament: { roomId: r.roomId }, status: MatchStatus.SIMULATED } });
    expect(saved.map((m) => m.id)).toEqual([match.id]);
  }, 60_000);
});

describe('restart', () => {
  it('a phase that ran out while the server was down moves on at start-up', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await advanceRoomPhase(r.roomId);
    await prisma.tradingWindow.update({ where: { roomId: r.roomId }, data: { closesAt: new Date(Date.now() - 60_000) } });

    // What the start-up pass does for each room in trading or the tournament (run for this
    // room only: other test files share the database).
    await driveRoomPhase(null, r.roomId);
    stopRoomPhaseTimer(r.roomId);

    expect((await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: r.roomId } })).status).toBe(TradingWindowStatus.CLOSED);
    expect((await getRoomPhase(r.roomId)).phase).toBe('SQUAD_SUBMISSION');
  }, 60_000);

  it('a tournament without a running match loop resumes from the next unplayed match on a state request, a page join or start-up; one run, nothing replayed', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven', 'eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    for (const t of r.teams) await lock(t);
    const [t1, t2] = await Promise.all([tokenFor(r.teams[0].captain), tokenFor(r.teams[1].captain)]);
    const [c1, c2] = await Promise.all([connect(t1), connect(t2)]);
    for (const c of [c1, c2]) {
      const snap = waitFor(c, 'tournament:snapshot');
      c.emit('tournament:join-room', { roomCode: r.code });
      await snap;
    }
    const played: Array<{ id: string; at: number }> = [];
    const winners: number[] = [];
    c1.on('tournament:match-simulated', (d: any) => played.push({ id: d.match.id, at: Date.now() }));
    c1.on('tournament:completed', () => winners.push(Date.now()));
    // The joins during squad submission started nothing. Now the stuck room: SIMULATION, every
    // match scheduled, no match loop.
    expect((await advanceRoomPhase(r.roomId)).entered).toEqual(['SIMULATION']);

    const intervalMs = 400;
    const stateRequest = async (token: string) =>
      (await tournamentRoute(request(`/api/rooms/${r.code}/tournament`, token), { params: { code: r.code } })).status;
    /** The server restarts: its match loop is gone. A second loop would play another match meanwhile. */
    const restart = async () => {
      stopRoomPhaseTimer(r.roomId);
      await new Promise((resolve) => setTimeout(resolve, intervalMs + 300));
    };

    phaseTimings.simulationIntervalMs = intervalMs;
    try {
      // Two state requests at once: one run, from the first match.
      let next = waitFor(c1, 'tournament:match-simulated');
      expect(await Promise.all([stateRequest(t1), stateRequest(t2)])).toEqual([200, 200]);
      await next;
      await restart();
      expect(played).toHaveLength(1);
      const first = await prisma.match.findUniqueOrThrow({ where: { id: played[0].id }, include: { _count: { select: { events: true } } } });

      // The page joining, for two teams at once: the next unplayed match.
      next = waitFor(c1, 'tournament:match-simulated');
      for (const c of [c1, c2]) c.emit('tournament:join-room', { roomCode: r.code });
      await next;
      await restart();
      expect(played).toHaveLength(2);

      // The start-up pass (restoreRoomPhases runs it for every room in the tournament; here for
      // this room only), with a state request at the same moment: the last match, then the winner.
      const done = waitFor<any>(c1, 'room:phase', (s) => s.phase === 'DONE', 30_000);
      await Promise.all([driveRoomPhase(io, r.roomId), stateRequest(t1)]);
      await done;

      const matches = await prisma.match.findMany({
        where: { tournament: { roomId: r.roomId } },
        include: { statistics: true, _count: { select: { events: true } } },
        orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
      });
      expect(matches).toHaveLength(3); // two semi-finals and the final
      expect(matches.every((m) => m.status === MatchStatus.SIMULATED && m.statistics)).toBe(true);
      // Each match played once, in play order; the first one untouched by the later runs.
      expect(played.map((p) => p.id)).toEqual(matches.map((m) => m.id));
      const again = matches.find((m) => m.id === first.id)!;
      expect([again.homeScore, again.awayScore, again.simulatedAt, again._count.events]).toEqual([
        first.homeScore,
        first.awayScore,
        first.simulatedAt,
        first._count.events,
      ]);
      // One run to the end: a single winner, one interval after the last result.
      expect(winners).toHaveLength(1);
      expect(winners[0] - played[2].at).toBeGreaterThanOrEqual(intervalMs - 100);
    } finally {
      phaseTimings.simulationIntervalMs = 60_000;
    }
    expect((await getRoomPhase(r.roomId)).phase).toBe('DONE');
  }, 60_000);

  it('start-up waits for the database: it checks again until the database answers, then restores', async () => {
    let attempts = 0;
    await waitForDatabase(async () => {
      attempts++;
      if (attempts < 3) throw new Error("Can't reach database server at `localhost:5432`");
    }, 20);
    expect(attempts).toBe(3);
    // With the database up, the real check passes at once.
    await expect(waitForDatabase()).resolves.toBeUndefined();
  });
});

// ------------------------------------------------------------------------------- votes

describe('auction votes (unanimous among connected teams)', () => {
  async function joinAuction(client: ClientSocketType, roomId: string, connectedTeams: number) {
    const votes = waitFor<any>(client, 'auction:votes', (v) => v.roomId === roomId && v.connectedTeams === connectedTeams);
    client.emit('auction:join', { roomId });
    return votes;
  }

  it('skip: needs every connected team; then the next player starts with no skip votes', async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    const both = await joinAuction(b, arena.roomId, 2);
    expect(both.skip).toMatchObject({ yes: 0, needed: 2 });
    const lot1 = await fx.currentLot(arena.roomId);

    const oneOfTwo = waitFor<any>(a, 'auction:votes', (v) => v.skip.yes === 1);
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    expect((await oneOfTwo).skip).toMatchObject({ yes: 1, needed: 2, teamIds: [arena.bidderA.teamId] });
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).currentLotId).toBe(lot1.id);

    const nextLot = waitFor<any>(a, 'auction:votes', (v) => v.lotId && v.lotId !== lot1.id);
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    const fresh = await nextLot;
    expect(fresh.skip).toMatchObject({ yes: 0, needed: 2 });
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot1.id } })).status).toBe(LotStatus.UNSOLD);
    const lot2 = await prisma.auctionLot.findUniqueOrThrow({ where: { id: fresh.lotId } });
    expect(lot2.status).toBe(LotStatus.IN_AUCTION);
    stopLotTimer(arena.roomId);
  }, 60_000);

  /**
   * A bid through the socket, as the auction page places it. Resolves on the state sent after
   * it, by which time the server has queued the vote check the bid starts.
   */
  async function socketBid(client: ClientSocketType, roomId: string, lotId: string, teamId: string, amount: number) {
    const placed = waitFor<any>(client, 'auction:bid-updated', (d) => d.lotId === lotId && d.winningTeamId === teamId);
    const state = waitFor<any>(client, 'auction:state', (s) => s.currentLot?.currentWinningTeamId === teamId);
    client.emit('auction:place-bid', { roomId, lotId, teamId, amount });
    await placed;
    await state;
  }

  it('every team but the highest bidder skips: the player is sold to it at once, at its bid', async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    await joinAuction(a, arena.roomId, 1);
    const lot = await fx.currentLot(arena.roomId);
    const purse = (await prisma.team.findUniqueOrThrow({ where: { id: arena.bidderA.teamId } })).purse;

    // A bid alone sells nothing early: no other team is connected to skip him, so the timer decides.
    await socketBid(a, arena.roomId, lot.id, arena.bidderA.teamId, lot.basePrice);
    await evaluateAuctionVotes(io, arena.roomId); // runs after the check the bid started
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);

    // B joins and skips: every team but A -> sold to A now, at A's bid.
    const b = await connect(arena.bidderB.token);
    await joinAuction(b, arena.roomId, 2);
    const sold = waitFor<any>(a, 'auction:player-sold', (d) => d.lotId === lot.id);
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    expect(await sold).toMatchObject({ teamId: arena.bidderA.teamId, price: lot.basePrice });

    const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(closed).toMatchObject({ status: LotStatus.SOLD, soldToTeamId: arena.bidderA.teamId, soldPrice: lot.basePrice });
    expect(closed.timerEndsAt!.getTime()).toBeGreaterThan(Date.now()); // its countdown had not run out
    const team = await prisma.team.findUniqueOrThrow({ where: { id: arena.bidderA.teamId } });
    expect(team.purse).toBeCloseTo(purse - lot.basePrice);
    const event = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.PLAYER_SOLD },
    });
    expect(event.details).toMatchObject({ lotId: lot.id, closedBy: 'SKIP_VOTES' });

    // The next player follows after the usual pause, with no skip votes.
    const next = await waitFor<any>(a, 'auction:votes', (v) => v.lotId && v.lotId !== lot.id);
    expect(next.skip).toMatchObject({ yes: 0, needed: 2 });
    stopLotTimer(arena.roomId);
  }, 60_000);

  it('every other team skipped him before anyone bid: the first bid wins him at once', async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    await joinAuction(b, arena.roomId, 2);
    const lot = await fx.currentLot(arena.roomId);

    // B skips (1 of 2): nobody has bid, so he stays on the block.
    const skipped = waitFor<any>(a, 'auction:votes', (v) => v.skip.yes === 1);
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    await skipped;
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);

    // A bids: every team but A has skipped -> sold to A now, at its bid.
    const sold = waitFor<any>(a, 'auction:player-sold', (d) => d.lotId === lot.id);
    const nextLot = waitFor<any>(a, 'auction:lot-changed');
    await socketBid(a, arena.roomId, lot.id, arena.bidderA.teamId, lot.basePrice);
    expect(await sold).toMatchObject({ teamId: arena.bidderA.teamId, price: lot.basePrice });
    const event = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.PLAYER_SOLD },
    });
    expect(event.details).toMatchObject({ lotId: lot.id, closedBy: 'SKIP_VOTES' });
    await nextLot;
    stopLotTimer(arena.roomId);
  }, 60_000);

  it("a team's bid withdraws its own skip vote; once every other team skips, the bid wins at once", async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    await joinAuction(b, arena.roomId, 2);
    const lot = await fx.currentLot(arena.roomId);

    // B votes to skip, then bids after all: its vote is withdrawn, and A has not skipped.
    const skipped = waitFor<any>(a, 'auction:votes', (v) => v.skip.yes === 1);
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    await skipped;
    const withdrawn = waitFor<any>(a, 'auction:votes', (v) => v.skip.yes === 0);
    await socketBid(b, arena.roomId, lot.id, arena.bidderB.teamId, lot.basePrice);
    expect((await withdrawn).skip).toMatchObject({ yes: 0, needed: 2, teamIds: [] });
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);

    // A skips: every team but B -> sold to B now, at B's bid.
    const sold = waitFor<any>(a, 'auction:player-sold', (d) => d.lotId === lot.id);
    const nextLot = waitFor<any>(a, 'auction:lot-changed');
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    expect(await sold).toMatchObject({ teamId: arena.bidderB.teamId, price: lot.basePrice });
    expect(await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({
      status: LotStatus.SOLD,
      soldToTeamId: arena.bidderB.teamId,
    });
    await nextLot;
    stopLotTimer(arena.roomId);
  }, 60_000);

  it('the highest bidder pressing Skip too still gets him once every other team skips; outbid, its press is withdrawn', async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    await joinAuction(b, arena.roomId, 2);
    const lot = await fx.currentLot(arena.roomId);
    const purse = (await prisma.team.findUniqueOrThrow({ where: { id: arena.bidderB.teamId } })).purse;
    // Read once the vote check in progress has finished (checks run one at a time per room).
    const liveStatus = async () => {
      await evaluateAuctionVotes(io, arena.roomId);
      return (await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status;
    };

    // A bids and presses Skip ("finish now"): B has not skipped, so he stays on the block.
    await socketBid(a, arena.roomId, lot.id, arena.bidderA.teamId, lot.basePrice);
    const aSkipped = waitFor<any>(a, 'auction:votes', (v) => v.skip.yes === 1);
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    expect((await aSkipped).skip).toMatchObject({ yes: 1, needed: 2, teamIds: [arena.bidderA.teamId] });
    expect(await liveStatus()).toBe(LotStatus.IN_AUCTION);

    // B outbids A: A's press, made while it led, is withdrawn, so B does not win him at once.
    const withdrawn = waitFor<any>(a, 'auction:votes', (v) => v.lotId === lot.id && v.skip.yes === 0);
    const outbid = lot.basePrice + 2; // covers the largest Rush increment (lots over $15M)
    await socketBid(b, arena.roomId, lot.id, arena.bidderB.teamId, outbid);
    expect((await withdrawn).skip).toMatchObject({ yes: 0, needed: 2, teamIds: [] });
    expect(await liveStatus()).toBe(LotStatus.IN_AUCTION);

    // B presses Skip, then A does: every team skipped, and the bid wins (not unsold).
    const bSkipped = waitFor<any>(a, 'auction:votes', (v) => v.skip.yes === 1);
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    expect((await bSkipped).skip).toMatchObject({ teamIds: [arena.bidderB.teamId] });
    expect(await liveStatus()).toBe(LotStatus.IN_AUCTION);
    const sold = waitFor<any>(a, 'auction:player-sold', (d) => d.lotId === lot.id);
    const nextLot = waitFor<any>(a, 'auction:lot-changed');
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'skip' });
    expect(await sold).toMatchObject({ teamId: arena.bidderB.teamId, price: outbid });
    expect(await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({
      status: LotStatus.SOLD,
      soldToTeamId: arena.bidderB.teamId,
      soldPrice: outbid,
    });
    expect((await prisma.team.findUniqueOrThrow({ where: { id: arena.bidderB.teamId } })).purse).toBeCloseTo(purse - outbid);
    await nextLot;
    stopLotTimer(arena.roomId);
  }, 60_000);

  it('the early sale goes only to the team still holding the highest bid, only while the player is live; a vote skip or an unsold close never discards a bid', async () => {
    const arena = await fx.setupArena();
    const { lot, price } = await fx.bidOpening(arena, 'A');
    const sellTo = (teamId: string) =>
      finalizeCurrentLot(arena.roomId, { source: 'SKIP_VOTES', closeIf: { lotId: lot.id, leader: teamId } });

    // A unanimous skip vote that takes the lock after this bid closes nothing: the bid stands.
    await expect(
      advanceAuction(arena.roomId, { skipCurrentLot: true, expectedLotId: lot.id, unlessBid: true })
    ).rejects.toBeInstanceOf(AuctionStateError);
    expect(await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({
      status: LotStatus.IN_AUCTION,
      currentWinningTeamId: arena.bidderA.teamId,
    });

    // B outbid A before the sale to A took the lock: nothing is sold.
    const outbid = price + 2; // covers the largest Rush increment (lots over $15M)
    await placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderB.teamId, userId: arena.bidderB.userId, amount: outbid });
    expect(await sellTo(arena.bidderA.teamId)).toBeNull();
    // Nobody could afford him when checked, but a bid landed before the unsold close took the lock.
    expect(
      await finalizeCurrentLot(arena.roomId, { source: 'NOBODY_CAN_AFFORD', closeIf: { lotId: lot.id, leader: null } })
    ).toBeNull();
    // Paused: nothing is sold either.
    await pauseAuction(arena.roomId, arena.adminId);
    expect(await sellTo(arena.bidderB.teamId)).toBeNull();
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);

    await resumeAuction(arena.roomId, arena.adminId);
    expect(await sellTo(arena.bidderB.teamId)).toMatchObject({
      isSold: true,
      winningTeamId: arena.bidderB.teamId,
      winningPrice: outbid,
    });
    expect(await sellTo(arena.bidderB.teamId)).toBeNull(); // already sold: nothing more happens
  }, 60_000);

  it('no other team can place a higher bid: the player is sold to the bidder at once', async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    await joinAuction(b, arena.roomId, 2);
    const lot = await fx.currentLot(arena.roomId);
    const outbid = lot.basePrice + 2; // covers the largest Rush increment (lots over $15M)

    // A opens and B could still outbid it, so the timer decides. Checking B's bid writes nothing.
    await socketBid(a, arena.roomId, lot.id, arena.bidderA.teamId, lot.basePrice);
    await evaluateAuctionVotes(io, arena.roomId); // runs after the check the bid started
    const { userId } = arena.bidderB;
    const check = { roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderB.teamId, userId, amount: outbid };
    expect(await placeBid({ ...check, dryRun: true })).toEqual({ success: true });
    expect(await prisma.bid.count({ where: { lotId: lot.id } })).toBe(1);
    expect(await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({
      status: LotStatus.IN_AUCTION,
      currentWinningTeamId: arena.bidderA.teamId,
      currentPrice: lot.basePrice,
    });

    // A can no longer pay for a higher bid: B's bid wins at once, with the countdown still running.
    await prisma.team.update({ where: { id: arena.bidderA.teamId }, data: { purse: 1 } });
    const purse = (await prisma.team.findUniqueOrThrow({ where: { id: arena.bidderB.teamId } })).purse;
    const sold = waitFor<any>(a, 'auction:player-sold', (d) => d.lotId === lot.id);
    const nextLot = waitFor<any>(a, 'auction:lot-changed');
    await socketBid(b, arena.roomId, lot.id, arena.bidderB.teamId, outbid);
    expect(await sold).toMatchObject({ teamId: arena.bidderB.teamId, price: outbid });
    const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(closed).toMatchObject({ status: LotStatus.SOLD, soldToTeamId: arena.bidderB.teamId, soldPrice: outbid });
    expect(closed.timerEndsAt!.getTime()).toBeGreaterThan(Date.now()); // its countdown had not run out
    expect((await prisma.team.findUniqueOrThrow({ where: { id: arena.bidderB.teamId } })).purse).toBeCloseTo(purse - outbid);
    const event = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.PLAYER_SOLD },
    });
    expect(event.details).toMatchObject({ lotId: lot.id, closedBy: 'NOBODY_CAN_OUTBID' });
    await nextLot;
    stopLotTimer(arena.roomId);
  }, 60_000);

  it('nobody can afford the player: he goes unsold at once, and so does the next one nobody can afford', async () => {
    const arena = await fx.setupArena();
    const lot1 = await fx.currentLot(arena.roomId);
    const lot2 = await prisma.auctionLot.findFirstOrThrow({
      where: { roundId: lot1.roundId, status: LotStatus.UPCOMING },
      orderBy: { lotOrder: 'asc' },
    });
    // The next two players open at $500M, more than any team has ($100M); every later one at $1M.
    await prisma.auctionLot.updateMany({ where: { id: { in: [lot1.id, lot2.id] } }, data: { basePrice: 500, currentPrice: 500 } });
    await prisma.auctionLot.updateMany({
      where: { roomId: arena.roomId, status: LotStatus.UPCOMING, id: { not: lot2.id } },
      data: { basePrice: 1, currentPrice: 1 },
    });

    const a = await connect(arena.bidderA.token);
    const unsold: string[] = [];
    a.on('auction:player-unsold', (d: any) => unsold.push(d.lotId));
    const lot3Live = waitFor<any>(a, 'auction:lot-changed', (d) => ![lot1.id, lot2.id].includes(d.lot?.id), 30_000);
    // Joining checks the player on the block; the second one is checked when his countdown starts.
    await joinAuction(a, arena.roomId, 1);
    const lot3 = (await lot3Live).lot;
    expect(unsold).toEqual([lot1.id, lot2.id]);

    const events = await prisma.auctionEvent.findMany({
      where: { roomId: arena.roomId, type: AuctionEventType.PLAYER_UNSOLD },
      orderBy: { timestamp: 'asc' },
    });
    expect(events.map((e) => e.details)).toMatchObject([
      { lotId: lot1.id, closedBy: 'NOBODY_CAN_AFFORD' },
      { lotId: lot2.id, closedBy: 'NOBODY_CAN_AFFORD' },
    ]);
    for (const [lot, event] of [lot1, lot2].map((l, i) => [l, events[i]] as const)) {
      const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
      expect(closed.status).toBe(LotStatus.UNSOLD);
      expect(closed.timerEndsAt!.getTime()).toBeGreaterThan(event.timestamp.getTime()); // before his countdown ran out
    }
    // A player teams can afford stays on the block, and nobody was charged.
    await evaluateAuctionVotes(io, arena.roomId);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot3.id } })).status).toBe(LotStatus.IN_AUCTION);
    const purses = await prisma.team.findMany({ where: { roomId: arena.roomId }, select: { purse: true } });
    expect(purses.map((t) => t.purse)).toEqual([100, 100]);

    // His countdown ran out (every bid is refused for that alone): the timer closes him, not this check.
    stopLotTimer(arena.roomId);
    await prisma.auctionLot.update({ where: { id: lot3.id }, data: { timerEndsAt: new Date(Date.now() - 2000) } });
    await evaluateAuctionVotes(io, arena.roomId);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot3.id } })).status).toBe(LotStatus.IN_AUCTION);
  }, 60_000);

  it('stop: a team disconnecting lowers the bar; the auction ends and trading opens by itself', async () => {
    const arena = await fx.setupArena();
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    await joinAuction(b, arena.roomId, 2);

    const oneOfTwo = waitFor<any>(a, 'auction:votes', (v) => v.stop.yes === 1);
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'stop' });
    expect((await oneOfTwo).stop).toMatchObject({ yes: 1, needed: 2 });

    const completed = waitFor<any>(a, 'auction:completed');
    const trading = waitFor<any>(a, 'room:phase', (s) => s.phase === 'TRADING' && s.phaseEndsAt);
    b.disconnect();
    expect((await completed).endedBy).toBe('VOTE');
    const phase = await trading;

    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(auction.status).toBe(AuctionStatus.AUCTION_COMPLETED);
    const event = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_COMPLETED },
    });
    expect(event.details).toMatchObject({ endedBy: 'VOTE', endedByAdmin: false });
    const w = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(w.status).toBe(TradingWindowStatus.OPEN);
    expect(phase.phaseEndsAt).toBe(w.closesAt!.toISOString());
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  async function fillSquad(teamId: string, used = new Set<string>()) {
    await prisma.squad.createMany({
      data: pickOutfield(15, used).map((playerId) => ({ teamId, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
    });
  }

  it('a team with a full squad counts as yes', async () => {
    const arena = await fx.setupArena();
    await fillSquad(arena.bidderA.teamId);
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    // B first: with only full team A connected, the auction would end at once.
    await joinAuction(b, arena.roomId, 1);
    const status = await joinAuction(a, arena.roomId, 2);
    expect(status.fullTeamIds).toEqual([arena.bidderA.teamId]);
    expect(status.stop).toMatchObject({ yes: 1, needed: 2 });
    expect(status.skip).toMatchObject({ yes: 1, needed: 2 });

    const completed = waitFor<any>(b, 'auction:completed');
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'stop' });
    expect((await completed).endedBy).toBe('VOTE');
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  it('the auction ends on its own when every connected team has a full squad', async () => {
    const arena = await fx.setupArena();
    const used = new Set<string>();
    await fillSquad(arena.bidderA.teamId, used);
    await fillSquad(arena.bidderB.teamId, used);
    const a = await connect(arena.bidderA.token);
    const completed = waitFor<any>(a, 'auction:completed');
    a.emit('auction:join', { roomId: arena.roomId });
    expect((await completed).endedBy).toBe('FULL_SQUADS');
    const event = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_COMPLETED },
    });
    expect(event.details).toMatchObject({ endedBy: 'FULL_SQUADS', endedByAdmin: false });
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  it('only team members can vote, and only while the auction runs', async () => {
    const notStarted = await fx.setupArena({ start: false });
    const a = await connect(notStarted.bidderA.token);
    await joinAuction(a, notStarted.roomId, 1);
    const early = waitFor<any>(a, 'auction:error');
    a.emit('auction:vote', { roomId: notStarted.roomId, kind: 'stop' });
    expect((await early).message).toMatch(/not started/);

    const arena = await fx.setupArena();
    const admin = await connect(arena.adminToken);
    admin.emit('auction:join', { roomId: arena.roomId });
    await waitFor(admin, 'auction:state');
    const refused = waitFor<any>(admin, 'auction:error');
    admin.emit('auction:vote', { roomId: arena.roomId, kind: 'stop' });
    expect((await refused).message).toMatch(/Only members of a team/);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).not.toBe(
      AuctionStatus.AUCTION_COMPLETED
    );
    stopLotTimer(arena.roomId);
  }, 60_000);
});

// ------------------------------------------------------------------------------- auction start

describe('auction start: every franchise ready, or the countdown', () => {
  async function joinAuction(client: ClientSocketType, roomId: string, connectedTeams: number) {
    const votes = waitFor<any>(client, 'auction:votes', (v) => v.roomId === roomId && v.connectedTeams === connectedTeams);
    client.emit('auction:join', { roomId });
    return votes;
  }

  /** Joins the room's lobby channel, as the lobby page does. */
  async function joinLobby(client: ClientSocketType, roomId: string) {
    const joined = waitFor<any>(client, 'joined_room', (d) => d.roomId === roomId);
    client.emit('join_room', roomId);
    await joined;
  }

  it('marking the auction ready starts the countdown (phaseEndsAt, the same on every read); going back cancels it', async () => {
    const arena = await fx.setupArena({ start: false });
    const readyAt = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_INITIALIZED },
      orderBy: { timestamp: 'desc' },
    });
    const phase = await getRoomPhase(arena.roomId);
    expect(phase.phase).toBe('LOBBY');
    expect(Date.parse(phase.phaseEndsAt!)).toBe(readyAt.timestamp.getTime() + AUCTION_START_SECONDS * 1000);
    expect((await getRoomPhase(arena.roomId)).phaseEndsAt).toBe(phase.phaseEndsAt); // a refresh sees the same deadline

    await updateRoomStatus(arena.adminId, arena.roomId, RoomStatus.REGISTRATION_CLOSED);
    expect(await getRoomPhase(arena.roomId)).toMatchObject({ phase: 'LOBBY', phaseEndsAt: null });
  });

  it('every franchise ready (on the auction page): the auction starts, once', async () => {
    const arena = await fx.setupArena({ start: false });
    const a = await connect(arena.bidderA.token);
    const b = await connect(arena.bidderB.token);
    await joinAuction(a, arena.roomId, 1);
    const both = await joinAuction(b, arena.roomId, 2);
    expect(both.ready).toMatchObject({ yes: 0, needed: 2 });

    const oneOfTwo = waitFor<any>(a, 'auction:votes', (v) => v.ready.yes === 1);
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    expect((await oneOfTwo).ready).toMatchObject({ yes: 1, needed: 2, teamIds: [arena.bidderA.teamId] });
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_READY);

    const started: unknown[] = [];
    a.on('auction:started', (d) => started.push(d));
    const live = waitFor<any>(a, 'room:phase', (s) => s.phase === 'AUCTION');
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    await live;

    // Neither a late vote nor the countdown starts it again.
    const late = waitFor<any>(b, 'auction:error');
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    expect((await late).message).toMatch(/not waiting to start/);
    await startAuctionNow(io, arena.roomId);
    await new Promise((r) => setTimeout(r, 200));
    expect(started).toHaveLength(1);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_ACTIVE);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_STARTED } })).toBe(1);
    stopLotTimer(arena.roomId);
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  it('the countdown starts the auction when it runs out, with nobody ready', async () => {
    const arena = await fx.setupArena({ start: false });
    // Marked ready almost AUCTION_START_SECONDS ago: the countdown has 300 ms left.
    await prisma.auctionEvent.updateMany({
      where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_INITIALIZED },
      data: { timestamp: new Date(Date.now() - AUCTION_START_SECONDS * 1000 + 300) },
    });
    const a = await connect(arena.bidderA.token);
    // Ready counts every franchise, connected or not.
    expect((await joinAuction(a, arena.roomId, 1)).ready).toMatchObject({ yes: 0, needed: 2 });

    const started = waitFor<any>(a, 'auction:started');
    await driveRoomPhase(io, arena.roomId); // arms the countdown, as marking ready and a restart do
    expect((await started).roomId).toBe(arena.roomId);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_ACTIVE);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.LOT_ACTIVE);
    stopLotTimer(arena.roomId);
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  it('nobody starts it by hand (REST or socket); the room keeps waiting', async () => {
    const arena = await fx.setupArena({ start: false });
    const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    const res = await startAuctionRoute(request(`/api/rooms/${code}/auction/start`, arena.adminToken, 'POST'));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(AUCTION_STARTS_ON_ITS_OWN);

    const admin = await connect(arena.adminToken);
    const refused = waitFor<any>(admin, 'auction:error');
    admin.emit('auction:admin-start', { roomId: arena.roomId });
    expect((await refused).message).toBe(AUCTION_STARTS_ON_ITS_OWN);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_READY);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.READY);
  });

  it('lobby: the auction starts as soon as every franchise is ready, during registration (no admin step)', async () => {
    const arena = await fx.setupArena({ lobby: true }); // registration open, 2 of 8 slots filled
    const a = await connect(arena.bidderA.token);
    const counts = waitFor<any>(a, 'auction:votes', (v) => v.roomId === arena.roomId);
    await joinLobby(a, arena.roomId);
    // Every franchise counts, connected or not.
    expect((await counts).ready).toMatchObject({ yes: 0, needed: 2 });

    // Only franchise members vote.
    const admin = await connect(arena.adminToken);
    await joinLobby(admin, arena.roomId);
    const refused = waitFor<any>(admin, 'auction:error');
    admin.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    expect((await refused).message).toMatch(/Only members of a team/);

    // One of two ready: nothing happens yet.
    const oneOfTwo = waitFor<any>(a, 'auction:votes', (v) => v.ready.yes === 1);
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    expect((await oneOfTwo).ready).toMatchObject({ yes: 1, needed: 2, teamIds: [arena.bidderA.teamId] });
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.WAITING);

    const b = await connect(arena.bidderB.token);
    await joinLobby(b, arena.roomId);
    const started = waitFor<any>(a, 'auction:started');
    b.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    expect((await started).roomId).toBe(arena.roomId);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_ACTIVE);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.LOT_ACTIVE);
    const marks = await prisma.auctionEvent.findMany({
      where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_INITIALIZED },
    });
    expect(marks.map((m) => m.details)).toContainEqual(expect.objectContaining({ markedReady: true, automatic: 'ALL_TEAMS_READY' }));
    stopLotTimer(arena.roomId);
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  it('filling the last franchise slot starts the countdown by itself, the first time only', async () => {
    const arena = await fx.setupArena({ lobby: true, maxTeams: 2 });
    const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    // B leaves (its franchise is gone): a single franchise cannot vote.
    await leaveTeam(arena.bidderB.userId, arena.bidderB.teamId);
    const a = await connect(arena.bidderA.token);
    await joinLobby(a, arena.roomId);
    const alone = waitFor<any>(a, 'auction:error');
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    expect((await alone).message).toMatch(/two franchises/);

    // B forms a franchise again through the API: every slot is filled, and the countdown starts.
    const ready = waitFor<any>(a, 'room:status-updated', (s) => s.roomId === arena.roomId && s.status === RoomStatus.AUCTION_READY);
    const countdown = waitFor<any>(a, 'room:phase', (s) => s.roomId === arena.roomId && s.phase === 'LOBBY' && s.phaseEndsAt);
    const res = await createTeamRoute(
      request(`/api/rooms/${code}/teams`, arena.bidderB.token, 'POST', { name: `Bravo again ${stamp}` }),
      { params: { code } }
    );
    expect(res.status).toBe(201);
    await ready;
    const marked = await prisma.auctionEvent.findFirstOrThrow({
      where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_INITIALIZED },
    });
    expect(marked.details).toMatchObject({ markedReady: true, automatic: 'ROOM_FULL' });
    expect(Date.parse((await countdown).phaseEndsAt)).toBe(marked.timestamp.getTime() + AUCTION_START_SECONDS * 1000);

    // A's ready vote counts during the countdown; the admin cancelling the countdown clears it.
    const oneOfTwo = waitFor<any>(a, 'auction:votes', (v) => v.ready.yes === 1);
    a.emit('auction:vote', { roomId: arena.roomId, kind: 'ready' });
    await oneOfTwo;
    const cleared = waitFor<any>(a, 'auction:votes', (v) => v.ready.yes === 0);
    const back = await roomRoute(request(`/api/rooms/${code}`, arena.adminToken, 'PATCH', { status: 'REGISTRATION_CLOSED' }), {
      params: { code },
    });
    expect(back.status).toBe(200);
    await cleared;

    // Reopening registration in the full room does not start a new countdown by itself.
    const reopen = await roomRoute(request(`/api/rooms/${code}`, arena.adminToken, 'PATCH', { status: 'WAITING' }), {
      params: { code },
    });
    expect(reopen.status).toBe(200);
    await refreshLobby(io, arena.roomId); // what a page opening the room runs
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.WAITING);
    expect(await getRoomPhase(arena.roomId)).toMatchObject({ phase: 'LOBBY', phaseEndsAt: null });
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);

  it('a room whose slots were all filled before it had a countdown gets one when a page opens it', async () => {
    const arena = await fx.setupArena({ lobby: true, maxTeams: 2 }); // full, registration still open
    expect(await getRoomPhase(arena.roomId)).toMatchObject({ phase: 'LOBBY', phaseEndsAt: null });
    const a = await connect(arena.bidderA.token);
    const countdown = waitFor<any>(a, 'room:phase', (s) => s.roomId === arena.roomId && s.phaseEndsAt);
    await joinLobby(a, arena.roomId);
    const phase = await countdown;
    expect(phase.phase).toBe('LOBBY');
    expect(Date.parse(phase.phaseEndsAt) - Date.now()).toBeGreaterThan((AUCTION_START_SECONDS - 10) * 1000);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_READY);
    stopRoomPhaseTimer(arena.roomId);
  }, 60_000);
});

// ------------------------------------------------------------------------------- trading

describe('trade selection and server checks', () => {
  it('players picked from the squad API can be offered; ownership, squad size and duplicates are checked', async () => {
    const r = await postAuctionRoom(['fifteen', 'fifteen']);
    const [a, b] = r.teams;
    await advanceRoomPhase(r.roomId); // trading opens
    const tokenA = await tokenFor(a.captain);

    const squadOf = async (teamId: string) => {
      const res = await squadRoute(request(`/api/rooms/${r.code}/teams/${teamId}/squad`, tokenA), {
        params: { code: r.code, teamId },
      });
      return (await res.json()).squad.allPlayers as Array<{ playerId: string; name: string; primaryPosition: string }>;
    };
    const mine = await squadOf(a.id);
    const theirs = await squadOf(b.id);
    expect(mine).toHaveLength(15);
    expect(theirs).toHaveLength(15);
    expect(mine.every((p) => p.playerId && p.name && p.primaryPosition)).toBe(true);

    const give = mine.find((p) => p.playerId === a.extras[0])!;
    const take = theirs.find((p) => p.playerId === b.extras[0])!;
    const propose = async (body: Record<string, unknown>, token = tokenA) =>
      (await offersRoute(request(`/api/rooms/${r.code}/trading/offers`, token, 'POST', body), { params: { code: r.code } })).json();

    const created = await propose({
      senderTeamId: a.id,
      receiverTeamId: b.id,
      offeredPlayerIds: [give.playerId],
      requestedPlayerIds: [take.playerId],
    });
    expect(created.success).toBe(true);

    // The same offer again, or its mirror image from the other team: duplicates.
    const again = await propose({ senderTeamId: a.id, receiverTeamId: b.id, offeredPlayerIds: [give.playerId], requestedPlayerIds: [take.playerId] });
    expect(again).toMatchObject({ success: false, error: expect.stringMatching(/identical trade offer/) });
    const mirror = await propose(
      { senderTeamId: b.id, receiverTeamId: a.id, offeredPlayerIds: [take.playerId], requestedPlayerIds: [give.playerId] },
      await tokenFor(b.captain)
    );
    expect(mirror).toMatchObject({ success: false, error: expect.stringMatching(/identical trade offer/) });

    // Ownership: a player of the other team cannot be offered.
    const notMine = await propose({ senderTeamId: a.id, receiverTeamId: b.id, offeredPlayerIds: [take.playerId], requestedPlayerIds: [b.extras[1]] });
    expect(notMine).toMatchObject({ success: false, error: expect.stringMatching(/does not currently own/) });

    // Squad limit (the room's maxPlayers): one for two would take team A to 16.
    await prisma.roomSettings.update({ where: { roomId: r.roomId }, data: { maxPlayers: 15 } });
    const tooMany = await propose({
      senderTeamId: a.id,
      receiverTeamId: b.id,
      offeredPlayerIds: [a.extras[1]],
      requestedPlayerIds: [b.extras[1], b.extras[2]],
    });
    expect(tooMany).toMatchObject({ success: false, error: expect.stringMatching(/squad limit of 15/) });

    // The receiver accepts: the players change teams.
    const accepted = await acceptTradeOffer(b.captain.id, created.offer.id, created.offer.currentVersionNumber ?? 1);
    expect(accepted.executed).toBe(true);
    expect(await prisma.squad.findFirst({ where: { teamId: a.id, playerId: take.playerId } })).not.toBeNull();
    expect(await prisma.squad.findFirst({ where: { teamId: b.id, playerId: give.playerId } })).not.toBeNull();
    stopRoomPhaseTimer(r.roomId);
  }, 60_000);
});

// ------------------------------------------------------------------------------- counteroffers

describe('counteroffers: each one a new version that only the other team can accept', () => {
  it('a counter must change the terms, its author cannot accept it, and the latest version executes', async () => {
    const r = await postAuctionRoom(['fifteen', 'fifteen']);
    const [a, b] = r.teams;
    await advanceRoomPhase(r.roomId); // trading opens
    const created = await (
      await offersRoute(
        request(`/api/rooms/${r.code}/trading/offers`, await tokenFor(a.captain), 'POST', {
          senderTeamId: a.id,
          receiverTeamId: b.id,
          offeredPlayerIds: [a.extras[0]],
          requestedPlayerIds: [b.extras[0]],
        }),
        { params: { code: r.code } }
      )
    ).json();
    expect(created.success).toBe(true);
    const offerId: string = created.offer.id;

    // The proposer agreed by proposing: only the other team can accept version 1.
    await expect(acceptTradeOffer(a.captain.id, offerId, 1)).rejects.toThrow(/only the other team can accept/);

    // A counter that repeats the terms is refused (accepting is how to agree to them).
    await expect(
      createCounterOffer(b.captain.id, offerId, { offeredPlayerIds: [b.extras[0]], requestedPlayerIds: [a.extras[0]] })
    ).rejects.toThrow(/must change the terms/);

    // An edited counter (both sides changed) is version 2, written and agreed by team B.
    const v2 = await createCounterOffer(b.captain.id, offerId, {
      offeredPlayerIds: [b.extras[1]],
      requestedPlayerIds: [a.extras[1]],
      message: 'A different pair',
    });
    expect(v2).toMatchObject({ currentVersionNumber: 2, proposingTeamId: b.id, receiverAccepted: true, senderAccepted: false });
    expect(v2.comparison.senderSide.players.map((p) => p.id)).toEqual([a.extras[1]]);
    expect(v2.comparison.receiverSide.players.map((p) => p.id)).toEqual([b.extras[1]]);

    // Team B cannot accept or counter its own version; version 1 is stale.
    await expect(acceptTradeOffer(b.captain.id, offerId, 2)).rejects.toThrow(/only the other team can accept/);
    await expect(
      createCounterOffer(b.captain.id, offerId, { offeredPlayerIds: [b.extras[2]], requestedPlayerIds: [a.extras[2]] })
    ).rejects.toThrow(/cannot counteroffer your own proposal/);
    await expect(acceptTradeOffer(a.captain.id, offerId, 1)).rejects.toThrow(/outdated version 1/);

    // Team A accepts version 2: its terms are the ones that execute.
    const done = await acceptTradeOffer(a.captain.id, offerId, 2);
    expect(done.executed).toBe(true);
    expect(await prisma.squad.findFirst({ where: { teamId: a.id, playerId: b.extras[1] } })).not.toBeNull();
    expect(await prisma.squad.findFirst({ where: { teamId: b.id, playerId: a.extras[1] } })).not.toBeNull();
    expect(await prisma.squad.findFirst({ where: { teamId: b.id, playerId: a.extras[0] } })).toBeNull();
    stopRoomPhaseTimer(r.roomId);
  }, 60_000);
});

// ------------------------------------------------------------------------------- (a) trading control

describe('trading is never opened, reopened or closed by hand (a)', () => {
  async function windowState(roomId: string) {
    const w = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId } });
    return { status: w.status, closesAt: w.closesAt?.toISOString() ?? null, version: w.version };
  }

  it('every route is refused during trading and after it, and the phase never moves back', async () => {
    const arena = await fx.setupArena();
    const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    await endAuction(arena.roomId, arena.adminId);
    expect((await advanceRoomPhase(arena.roomId)).entered).toContain('TRADING');
    const admin = await connect(arena.adminToken);

    const tryEverything = async () => {
      // REST trading window controls, for the admin and for a member.
      for (const token of [arena.adminToken, arena.bidderA.token]) {
        for (const action of ['open', 'pause', 'resume', 'close']) {
          const res = await windowRoute(request(`/api/rooms/${code}/trading/window`, token, 'POST', { action }));
          expect(res.status).toBe(403);
          expect((await res.json()).error).toBe(TRADING_IS_AUTOMATIC);
        }
      }
      // The same controls over the socket.
      for (const action of ['open', 'pause', 'resume', 'close']) {
        const refused = waitFor<any>(admin, 'trade:error');
        admin.emit('trade:window-control', { roomId: arena.roomId, action });
        expect((await refused).message).toBe(TRADING_IS_AUTOMATIC);
      }
      // Back to the auction (unsold round, clearance round, next lot), REST and socket.
      for (const body of [{}, { clearance: true }]) {
        const res = await resumeUnsoldRoute(
          request(`/api/rooms/${code}/auction/resume-unsold`, arena.adminToken, 'POST', body),
          { params: { code } }
        );
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/cannot be reopened/);
      }
      const next = await nextLotRoute(request(`/api/rooms/${code}/auction/next`, arena.adminToken, 'POST'), { params: { code } });
      expect(next.status).toBe(400);
      for (const event of ['auction:admin-resume-unsold', 'auction:admin-next-lot']) {
        const refused = waitFor<any>(admin, 'auction:error');
        admin.emit(event, { roomId: arena.roomId, clearance: true });
        expect((await refused).message).toMatch(/cannot be reopened/);
      }
    };

    const during = await windowState(arena.roomId);
    await tryEverything();
    expect(await windowState(arena.roomId)).toEqual(during);
    expect(during.status).toBe(TradingWindowStatus.OPEN);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.TRADING);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.AUCTION_COMPLETED);
    expect((await getRoomPhase(arena.roomId)).phase).toBe('TRADING');

    // Trading closes on its timer; it stays closed whatever is tried.
    await prisma.tradingWindow.update({ where: { roomId: arena.roomId }, data: { closesAt: new Date(Date.now() - 1000) } });
    expect((await advanceRoomPhase(arena.roomId)).entered).toEqual(['SQUAD_SUBMISSION']);
    const after = await windowState(arena.roomId);
    await tryEverything();
    expect(await windowState(arena.roomId)).toEqual(after);
    expect(after.status).toBe(TradingWindowStatus.CLOSED);
    expect((await getRoomPhase(arena.roomId)).phase).toBe('SQUAD_SUBMISSION');
    stopRoomPhaseTimer(arena.roomId);
  }, 90_000);
});

// ------------------------------------------------------------------------------- Skip Trading votes

describe('Skip Trading: trading ends early once every team online votes', () => {
  /** Each team's captain with the room's trading page open. */
  async function onTradingPage(roomId: string, teams: PhaseTeam[]) {
    const clients: ClientSocketType[] = [];
    for (const t of teams) {
      const c = await connect(await tokenFor(t.captain));
      const joined = waitFor(c, 'trade:joined');
      c.emit('trade:join-room', { roomId });
      await joined;
      clients.push(c);
    }
    return clients;
  }
  const votesWhere = (c: ClientSocketType, match: (s: TradingSkipStatus) => boolean, ms?: number) =>
    waitFor<TradingSkipStatus>(c, 'trade:skip-votes', match, ms);
  const windowStatus = async (roomId: string) => (await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId } })).status;

  it('closes the window at once, expires open offers and starts squad submission', async () => {
    const r = await postAuctionRoom(['fifteen', 'fifteen'], { tradingDurationMinutes: 30 });
    const [a, b] = r.teams;
    await driveRoomPhase(io, r.roomId); // trading opens, its 30-minute timer armed
    const offer = await createTradeProposal(b.captain.id, r.roomId, b.id, {
      receiverTeamId: a.id,
      offeredPlayerIds: [b.extras[0]],
      requestedPlayerIds: [a.extras[0]],
    });
    const [ca, cb] = await onTradingPage(r.roomId, [a, b]);

    const one = votesWhere(cb, (s) => s.yes === 1);
    ca.emit('trade:vote-skip', { roomId: r.roomId });
    expect(await one).toMatchObject({ yes: 1, needed: 2, teamIds: [a.id], ended: false });
    expect(await windowStatus(r.roomId)).toBe(TradingWindowStatus.OPEN);

    const ended = votesWhere(ca, (s) => s.ended);
    const closed = waitFor<any>(ca, 'trade:window-updated', (s) => s.status === 'CLOSED');
    const phase = waitFor<any>(ca, 'room:phase', (s) => s.phase === 'SQUAD_SUBMISSION');
    const before = Date.now();
    cb.emit('trade:vote-skip', { roomId: r.roomId });
    expect(await ended).toMatchObject({ yes: 2, needed: 2, ended: true });
    await closed;
    // The ten minutes to lock elevens start now, not when the trading timer would have run out.
    const endsAt = Date.parse((await phase).phaseEndsAt);
    expect(endsAt).toBeGreaterThanOrEqual(before + SQUAD_SUBMISSION_MINUTES * 60_000 - 1000);
    expect(endsAt).toBeLessThanOrEqual(Date.now() + SQUAD_SUBMISSION_MINUTES * 60_000 + 1000);
    expect(await windowStatus(r.roomId)).toBe(TradingWindowStatus.CLOSED);
    expect((await getRoomPhase(r.roomId)).phase).toBe('SQUAD_SUBMISSION');
    expect((await prisma.tradeOffer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe(TradeStatus.EXPIRED);
    stopRoomPhaseTimer(r.roomId);
  }, 60_000);

  it('a team can withdraw its vote, and proposing or countering an offer withdraws it', async () => {
    const r = await postAuctionRoom(['fifteen', 'fifteen']);
    const [a, b] = r.teams;
    await advanceRoomPhase(r.roomId);
    const [ca, cb] = await onTradingPage(r.roomId, [a, b]);

    let next = votesWhere(cb, (s) => s.yes === 1);
    ca.emit('trade:vote-skip', { roomId: r.roomId });
    await next;
    next = votesWhere(cb, (s) => s.yes === 0);
    ca.emit('trade:vote-skip', { roomId: r.roomId, vote: false });
    await next;

    // A votes again, then proposes a trade (REST): it wants to trade after all.
    next = votesWhere(cb, (s) => s.yes === 1);
    ca.emit('trade:vote-skip', { roomId: r.roomId });
    await next;
    next = votesWhere(cb, (s) => s.yes === 0);
    const res = await offersRoute(
      request(`/api/rooms/${r.code}/trading/offers`, await tokenFor(a.captain), 'POST', {
        senderTeamId: a.id,
        receiverTeamId: b.id,
        offeredPlayerIds: [a.extras[0]],
        requestedPlayerIds: [b.extras[0]],
      }),
      { params: { code: r.code } }
    );
    expect(res.status).toBe(200);
    const { offer } = await res.json();
    await next;

    // B votes: not enough on its own. Then B counters (socket): its vote goes too.
    next = votesWhere(ca, (s) => s.yes === 1);
    cb.emit('trade:vote-skip', { roomId: r.roomId });
    expect(await next).toMatchObject({ yes: 1, needed: 2, teamIds: [b.id], ended: false });
    next = votesWhere(ca, (s) => s.yes === 0);
    cb.emit('trade:counter', { tradeOfferId: offer.id, offeredPlayerIds: [b.extras[1]], requestedPlayerIds: [a.extras[1]] });
    await next;
    expect(await windowStatus(r.roomId)).toBe(TradingWindowStatus.OPEN);
  }, 60_000);

  it('a team that never opened the room does not count; one that just left counts for a grace period', async () => {
    tradingVoteTimings.offlineGraceMs = 800;
    try {
      const r = await postAuctionRoom(['eleven', 'eleven', 'eleven']);
      const [a, b] = r.teams; // the third team never opens a page of the room
      await advanceRoomPhase(r.roomId);
      const [ca, cb] = await onTradingPage(r.roomId, [a, b]);

      const one = votesWhere(ca, (s) => s.yes === 1);
      ca.emit('trade:vote-skip', { roomId: r.roomId });
      expect(await one).toMatchObject({ yes: 1, needed: 2, ended: false });

      // B closes its page: it still counts for a moment, then A alone decides.
      const ended = votesWhere(ca, (s) => s.ended, 10_000);
      cb.disconnect();
      await new Promise((res) => setTimeout(res, 300));
      expect(await windowStatus(r.roomId)).toBe(TradingWindowStatus.OPEN);
      expect(await ended).toMatchObject({ yes: 1, needed: 1, ended: true });
      expect(await windowStatus(r.roomId)).toBe(TradingWindowStatus.CLOSED);
      stopRoomPhaseTimer(r.roomId);
    } finally {
      tradingVoteTimings.offlineGraceMs = 10_000;
    }
  }, 60_000);

  it('only a team in the room, from the trading page, while trading is open', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    const [a] = r.teams;
    await advanceRoomPhase(r.roomId);

    const ca = await connect(await tokenFor(a.captain));
    let refused = waitFor<any>(ca, 'trade:error');
    ca.emit('trade:vote-skip', { roomId: r.roomId }); // trading page not open
    expect((await refused).message).toMatch(/Open the transfer market/);

    const [admin] = await onTradingPage(r.roomId, [{ ...a, captain: r.admin }]); // the admin has no team
    refused = waitFor<any>(admin, 'trade:error');
    admin.emit('trade:vote-skip', { roomId: r.roomId });
    expect((await refused).message).toMatch(/Only members of a team/);

    await toSquadSubmissionFromTrading(r.roomId);
    const [late] = await onTradingPage(r.roomId, [a]);
    refused = waitFor<any>(late, 'trade:error');
    late.emit('trade:vote-skip', { roomId: r.roomId });
    expect((await refused).message).toMatch(/Trading is not open/);
    stopRoomPhaseTimer(r.roomId);
  }, 60_000);

  /** Trading (already open) closed by its timer. */
  async function toSquadSubmissionFromTrading(roomId: string) {
    await prisma.tradingWindow.update({ where: { roomId }, data: { closesAt: new Date(Date.now() - 1000) } });
    expect((await advanceRoomPhase(roomId)).entered).toEqual(['SQUAD_SUBMISSION']);
  }
});

// ------------------------------------------------------------------------------- (b) no trading after close

describe('no trading once trading has closed, even by crafted requests (b)', () => {
  it('after the deadline every trade action is refused, before and after the timer closes trading', async () => {
    const r = await postAuctionRoom(['fifteen', 'fifteen']);
    const [a, b] = r.teams;
    await advanceRoomPhase(r.roomId);
    const o1 = await createTradeProposal(a.captain.id, r.roomId, a.id, {
      receiverTeamId: b.id,
      offeredPlayerIds: [a.extras[0]],
      requestedPlayerIds: [b.extras[0]],
    });
    const o2 = await createTradeProposal(b.captain.id, r.roomId, b.id, {
      receiverTeamId: a.id,
      offeredPlayerIds: [b.extras[1]],
      requestedPlayerIds: [a.extras[1]],
    });
    const squads = () => prisma.squad.findMany({ where: { teamId: { in: [a.id, b.id] } }, orderBy: [{ teamId: 'asc' }, { playerId: 'asc' }] });
    const squadsBefore = await squads();

    const attempts = [
      () =>
        createTradeProposal(a.captain.id, r.roomId, a.id, {
          receiverTeamId: b.id,
          offeredPlayerIds: [a.extras[2]],
          requestedPlayerIds: [b.extras[2]],
        }),
      () => acceptTradeOffer(b.captain.id, o1.id, 1),
      () => createCounterOffer(b.captain.id, o1.id, { offeredPlayerIds: [b.extras[3]], requestedPlayerIds: [a.extras[3]] }),
      () => rejectTradeOffer(a.captain.id, o2.id),
      () => withdrawTradeOffer(a.captain.id, o1.id),
    ];

    // 1. The deadline has passed but the server's timer has not closed trading yet.
    await prisma.tradingWindow.update({ where: { roomId: r.roomId }, data: { closesAt: new Date(Date.now() - 1000) } });
    await expect(attempts[0]()).rejects.toThrow(/not currently open/);
    for (const attempt of attempts.slice(1)) await expect(attempt()).rejects.toThrow();
    // That first request closed trading and cancelled the open offers.
    expect((await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: r.roomId } })).status).toBe(TradingWindowStatus.CLOSED);
    expect((await prisma.tradeOffer.findMany({ where: { roomId: r.roomId } })).map((o) => o.status)).toEqual([
      TradeStatus.EXPIRED,
      TradeStatus.EXPIRED,
    ]);

    // 2. Crafted: offers forced back to pending in the closed window are still refused.
    await prisma.tradeOffer.updateMany({ where: { roomId: r.roomId }, data: { status: TradeStatus.PENDING } });
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(/not currently open/);
    const viaRoute = await (
      await offersRoute(
        request(`/api/rooms/${r.code}/trading/offers`, await tokenFor(a.captain), 'POST', {
          senderTeamId: a.id,
          receiverTeamId: b.id,
          offeredPlayerIds: [a.extras[2]],
          requestedPlayerIds: [b.extras[2]],
        }),
        { params: { code: r.code } }
      )
    ).json();
    expect(viaRoute.success).toBe(false);

    // Nothing changed hands, nothing new exists, and nobody is shown trade buttons.
    expect(await prisma.tradeOffer.count({ where: { roomId: r.roomId } })).toBe(2);
    expect(await prisma.tradeOfferVersion.count({ where: { tradeOffer: { roomId: r.roomId } } })).toBe(2);
    expect(await prisma.tradeTransaction.count({ where: { roomId: r.roomId } })).toBe(0);
    expect(await squads()).toEqual(squadsBefore);
    for (const viewer of [a.captain.id, b.captain.id]) {
      const dto = await getTradeOfferById(viewer, o1.id);
      expect([dto.canAccept, dto.canCounter, dto.canReject, dto.canWithdraw]).toEqual([false, false, false, false]);
    }
  }, 60_000);
});

// ------------------------------------------------------------------------------- (c) Lock Eleven

describe('Lock Eleven: once, then final (c)', () => {
  it('locking waits for squad submission, needs a legal eleven of the team, and happens once', async () => {
    const r = await postAuctionRoom(['fifteen', 'eleven', 'eleven']);
    const [a, b, c] = r.teams;
    const lockVia = async (t: PhaseTeam, assignments = t.assignments, user = t.captain) => {
      const res = await lineupRoute(
        request(`/api/rooms/${r.code}/teams/${t.id}/lineup`, await tokenFor(user), 'POST', {
          formation: Formation.F_433,
          assignments,
        }),
        { params: { code: r.code, teamId: t.id } }
      );
      return { status: res.status, body: await res.json() };
    };
    const lockedPlayers = async (teamId: string) =>
      (await prisma.finalLineupPlayer.findMany({ where: { lineup: { teamId } } })).map((p) => p.playerId).sort();

    // While trading is open: not yet.
    await advanceRoomPhase(r.roomId);
    expect(await lockVia(a)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/once trading has closed/) } });

    await toSquadSubmission(r.roomId);

    // The server checks the eleven: exactly 11, all from this team's squad, by the captain.
    expect((await lockVia(a, a.assignments.slice(0, 10))).body.error).toMatch(/exactly 11/);
    const foreign = a.assignments.map((x, i) => (i === 10 ? { ...x, playerId: b.assignments[10].playerId } : x));
    expect((await lockVia(a, foreign)).body.error).toMatch(/does not belong/);
    const member = await rawUser('mem');
    await prisma.roomMembership.create({ data: { roomId: r.roomId, userId: member.id, role: 'MEMBER' } });
    await prisma.teamMember.create({ data: { teamId: a.id, userId: member.id, role: 'MEMBER' } });
    expect((await lockVia(a, a.assignments, member)).body.error).toMatch(/Only the team captain/);
    expect(await prisma.finalLineup.findUnique({ where: { teamId: a.id } })).toBeNull();

    // The captain locks: final.
    const locked = await lockVia(a);
    expect(locked.status).toBe(200);
    expect(locked.body.lineup).toMatchObject({ status: LineupStatus.LOCKED, canEdit: false });
    const players = await lockedPlayers(a.id);
    expect(players).toEqual(a.assignments.map((x) => x.playerId).sort());

    // Nothing changes it afterwards: another lock (same or different eleven) or a draft save.
    const swapped = a.assignments.map((x, i) => (i === 10 ? { ...x, playerId: a.extras[0] } : x));
    expect((await lockVia(a)).body.error).toMatch(/already locked/);
    expect((await lockVia(a, swapped)).body.error).toMatch(/already locked/);
    const draft = await lineupDraftRoute(
      request(`/api/rooms/${r.code}/teams/${a.id}/lineup`, await tokenFor(a.captain), 'PUT', {
        formation: Formation.F_433,
        assignments: swapped,
      }),
      { params: { code: r.code, teamId: a.id } }
    );
    expect(draft.status).toBe(400);
    expect(await lockedPlayers(a.id)).toEqual(players);
    expect((await prisma.finalLineup.findUniqueOrThrow({ where: { teamId: a.id } })).status).toBe(LineupStatus.LOCKED);

    // Two locks at the same moment: exactly one wins.
    const both = await Promise.allSettled([lock(b), lock(b)]);
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(String((both.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason?.message)).toMatch(/already locked/);

    // The last team locks: the tournament starts, and no eleven can be locked any more.
    expect((await lockVia(c)).status).toBe(200);
    stopRoomPhaseTimer(r.roomId);
    expect((await getRoomPhase(r.roomId)).phase).toBe('SIMULATION');
    expect((await lockVia(c)).body.error).toMatch(/Squad submission is over/);
  }, 60_000);
});

describe('no hand controls: matches, elevens, room status, End Auction', () => {
  it('matches cannot be played by hand, over the route or the socket', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    await lock(r.teams[0]);
    await lock(r.teams[1]);
    expect((await advanceRoomPhase(r.roomId)).entered).toContain('SIMULATION');
    const match = await prisma.match.findFirstOrThrow({ where: { tournament: { roomId: r.roomId } } });

    const attempts = [
      { type: 'match', matchId: match.id },
      { type: 'round', tournamentId: match.tournamentId, roundNumber: match.roundNumber },
      { type: 'all', tournamentId: match.tournamentId },
    ];
    for (const user of [r.admin, r.teams[0].captain]) {
      const token = await tokenFor(user);
      for (const body of attempts) {
        const res = await simulateRoute(request(`/api/rooms/${r.code}/tournament/simulate`, token, 'POST', body));
        expect(res.status).toBe(403);
        expect((await res.json()).error).toBe(TOURNAMENT_IS_AUTOMATIC);
      }
    }
    const admin = await connect(await tokenFor(r.admin));
    for (const [event, body] of [
      ['tournament:simulate-match', attempts[0]],
      ['tournament:simulate-round', attempts[1]],
      ['tournament:simulate-all', attempts[2]],
    ] as const) {
      const refused = waitFor<{ message: string }>(admin, 'tournament:error');
      admin.emit(event, { roomCode: r.code, ...body });
      expect((await refused).message).toBe(TOURNAMENT_IS_AUTOMATIC);
    }
    expect(await prisma.match.count({ where: { tournamentId: match.tournamentId, status: MatchStatus.SIMULATED } })).toBe(0);
  }, 60_000);

  it('the admin cannot lock elevens for the teams (auto-lock and lineup lock routes)', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    const token = await tokenFor(r.admin);

    const auto = await autoLockRoute(request(`/api/rooms/${r.code}/tournament/auto-lock`, token, 'POST'));
    expect(auto.status).toBe(403);
    expect((await auto.json()).error).toBe(ELEVENS_ARE_LOCKED_BY_TEAMS);
    for (const t of r.teams) {
      const res = await adminLockRoute(request(`/api/rooms/${r.code}/teams/${t.id}/lineup/lock`, token, 'POST'));
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe(ELEVENS_ARE_LOCKED_BY_TEAMS);
    }
    expect(await prisma.finalLineup.count({ where: { team: { roomId: r.roomId } } })).toBe(0);
    expect((await getRoomPhase(r.roomId)).phase).toBe('SQUAD_SUBMISSION');
  });

  it('the admin cannot finish the room by hand during trading or the tournament', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await advanceRoomPhase(r.roomId); // trading opens
    await expect(updateRoomStatus(r.admin.id, r.roomId, RoomStatus.COMPLETED)).rejects.toThrow(/finishes on its own/);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: r.roomId } })).status).toBe(RoomStatus.TRADING);

    await toSquadSubmission(r.roomId);
    await lock(r.teams[0]);
    await lock(r.teams[1]);
    expect((await advanceRoomPhase(r.roomId)).entered).toContain('SIMULATION');
    await expect(updateRoomStatus(r.admin.id, r.roomId, RoomStatus.COMPLETED)).rejects.toThrow(/finishes on its own/);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: r.roomId } })).status).toBe(RoomStatus.TOURNAMENT);
  }, 60_000);

  it('End Auction is refused over the route and the socket; the auction goes on', async () => {
    const arena = await fx.setupArena();
    const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;

    const res = await endAuctionRoute(request(`/api/rooms/${code}/auction/end`, arena.adminToken, 'POST'));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(AUCTION_ENDS_ON_ITS_OWN);

    const admin = await connect(arena.adminToken);
    const refused = waitFor<{ message: string }>(admin, 'auction:error');
    admin.emit('auction:admin-end', { roomId: arena.roomId });
    expect((await refused).message).toBe(AUCTION_ENDS_ON_ITS_OWN);

    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(auction.status).not.toBe(AuctionStatus.AUCTION_COMPLETED);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.AUCTION_ACTIVE);
  });
});

describe('Arrival barrier: the auction and the tournament start once the managers are on screen', () => {
  const saved = { ...arrivalTimings };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  beforeAll(() => {
    arrivalTimings.maxWaitMs = 4000;
    arrivalTimings.leadMs = 300;
  });
  afterAll(() => {
    Object.assign(arrivalTimings, saved);
  });

  /** Both captains connected, each on a page of the room. */
  async function connectBoth(roomId: string, a: string, b: string) {
    const sa = await connect(a);
    const sb = await connect(b);
    const joined = [waitFor(sa, 'joined_room'), waitFor(sb, 'joined_room')];
    sa.emit('join_room', roomId);
    sb.emit('join_room', roomId);
    await Promise.all(joined);
    return [sa, sb];
  }

  it('holds the first player until every connected team has arrived, then opens him at one startsAt for all', async () => {
    const arena = await fx.setupArena({ start: false });
    const [a, b] = await connectBoth(arena.roomId, arena.bidderA.token, arena.bidderB.token);
    expect(await startAuctionNow(io, arena.roomId)).toBe(true);
    expect((await getRoomPhase(arena.roomId)).phase).toBe('AUCTION');

    const lot = await fx.currentLot(arena.roomId);
    const bid = () => placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderA.teamId, userId: arena.bidderA.userId, amount: lot.basePrice });
    await expect(bid()).rejects.toThrow(/every manager has arrived/);
    expect((await getAuctionSnapshot(arena.roomId))?.lotOpening).toEqual({ waiting: true, startsAt: null });

    const halfway = waitFor(b, 'room:arrivals', (st: any) => st.phase === 'AUCTION' && st.arrived === 1 && !st.done);
    a.emit('room:arrived', { roomId: arena.roomId, phase: 'AUCTION' });
    expect((await halfway).expected).toBe(2);

    const startsA = waitFor(a, 'auction:starts-at');
    const startsB = waitFor(b, 'auction:starts-at');
    const releasedAt = Date.now();
    b.emit('room:arrived', { roomId: arena.roomId, phase: 'AUCTION' });
    const [sa, sb] = await Promise.all([startsA, startsB]);
    expect(sa).toEqual(sb);
    const startsAt = Date.parse(sa.startsAt);
    expect(startsAt).toBeGreaterThanOrEqual(releasedAt);
    expect(startsAt).toBeLessThan(releasedAt + 2000);
    const settings = await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(Date.parse(sa.timerEndsAt) - startsAt).toBe(settings.baseCountdownSeconds * 1000);
    const stored = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(stored.timerEndsAt?.toISOString()).toBe(sa.timerEndsAt);

    // Not before startsAt; from it, like any lot.
    if (startsAt - Date.now() > 100) await expect(bid()).rejects.toThrow(/Bidding opens in/);
    await sleep(Math.max(0, startsAt - Date.now()) + 50);
    expect((await bid()).success).toBe(true);
    expect((await getAuctionSnapshot(arena.roomId))?.lotOpening).toBeNull();
  });

  it('does not wait for a team that disconnects, and a silent one only until the wait is over', async () => {
    const left = await fx.setupArena({ start: false });
    const [a1, b1] = await connectBoth(left.roomId, left.bidderA.token, left.bidderB.token);
    await startAuctionNow(io, left.roomId);
    const opened = waitFor(a1, 'auction:starts-at');
    a1.emit('room:arrived', { roomId: left.roomId, phase: 'AUCTION' });
    await sleep(200);
    const t0 = Date.now();
    b1.disconnect();
    await opened;
    expect(Date.now() - t0).toBeLessThan(2000);

    const silent = await fx.setupArena({ start: false });
    const [a2] = await connectBoth(silent.roomId, silent.bidderA.token, silent.bidderB.token);
    const t1 = Date.now();
    await startAuctionNow(io, silent.roomId);
    const timedOut = waitFor(a2, 'auction:starts-at');
    a2.emit('room:arrived', { roomId: silent.roomId, phase: 'AUCTION' });
    await timedOut;
    expect(Date.now() - t1).toBeGreaterThanOrEqual(arrivalTimings.maxWaitMs - 100);
  }, 20_000);

  it('still waits for a manager moving between two of the room\'s pages (connected, on no page for a moment)', async () => {
    const arena = await fx.setupArena({ start: false });
    const [a, b] = await connectBoth(arena.roomId, arena.bidderA.token, arena.bidderB.token);
    await startAuctionNow(io, arena.roomId);
    let opened = false;
    b.on('auction:starts-at', () => (opened = true));

    // A leaves the lobby's channel for the auction page; B arrives meanwhile.
    const counted = waitFor(b, 'room:arrivals', (st: any) => st.arrived === 1 && st.expected === 2 && !st.done);
    a.emit('leave_room', arena.roomId);
    await sleep(100);
    b.emit('room:arrived', { roomId: arena.roomId, phase: 'AUCTION' });
    await counted;
    await sleep(300);
    expect(opened).toBe(false);

    const startsAt = waitFor(b, 'auction:starts-at');
    const joined = waitFor(a, 'joined_room');
    a.emit('join_room', arena.roomId);
    await joined;
    a.emit('room:arrived', { roomId: arena.roomId, phase: 'AUCTION' });
    await startsAt;
  });

  it('ends squad submission once every manager online has locked (the others get their best eleven), and kicks off after they arrive', async () => {
    const r = await postAuctionRoom(['eleven', 'eleven']);
    await toSquadSubmission(r.roomId);
    // Only the first team's manager is online.
    const a = await connect(await tokenFor(r.teams[0].captain));
    const joined = waitFor(a, 'joined_room');
    a.emit('join_room', r.roomId);
    await joined;

    await lock(r.teams[0]);
    const state = await driveRoomPhase(io, r.roomId);
    expect(state?.phase).toBe('SIMULATION');
    const other = await prisma.finalLineup.findUniqueOrThrow({ where: { teamId: r.teams[1].id } });
    expect(other.status).toBe(LineupStatus.LOCKED);

    // On the tournament screen, but not arrived yet: nothing kicks off (a request does not force it).
    const snap = waitFor(a, 'tournament:snapshot');
    a.emit('tournament:join-room', { roomCode: r.code });
    await snap;
    await sleep(400);
    expect(await prisma.match.count({ where: { tournament: { roomId: r.roomId }, status: MatchStatus.SIMULATED } })).toBe(0);

    const kickOff = waitFor(a, 'tournament:match-started');
    const t0 = Date.now();
    a.emit('room:arrived', { roomId: r.roomId, phase: 'SIMULATION' });
    await kickOff;
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
