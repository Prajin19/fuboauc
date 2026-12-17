import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import {
  createRoom,
  joinRoomByCode,
  updateRoomSettings,
  updateRoomStatus,
  assertSquadSizeRules,
} from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import { finalizeCurrentLot, getAuctionSnapshot } from '../src/modules/auction/auction-state.service';
import { openTradingForTest } from './setup/trading-helpers';
import { createTradeProposal } from '../src/modules/trading/trade-offer.service';
import { acceptTradeOffer } from '../src/modules/trading/trade-execution.service';
import {
  AcquisitionType,
  AuctionMode,
  AuctionStatus,
  PlayerPosition,
  RoomStatus,
  RoomVisibility,
  TradeStatus,
} from '@prisma/client';
import { NextRequest } from 'next/server';
import { POST as acceptRoute } from '../src/app/api/rooms/[code]/trading/offers/[id]/accept/route';
import { POST as proposeRoute } from '../src/app/api/rooms/[code]/trading/offers/route';
import { POST as counterRoute } from '../src/app/api/rooms/[code]/trading/offers/[id]/counter/route';
import { POST as rejectRoute } from '../src/app/api/rooms/[code]/trading/offers/[id]/reject/route';
import { POST as withdrawRoute } from '../src/app/api/rooms/[code]/trading/offers/[id]/withdraw/route';
import { POST as windowRoute } from '../src/app/api/rooms/[code]/trading/window/route';
import { announceAcceptResult } from '../src/server/socket/trade-broadcast';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * Workflow regressions: room status shortcuts, settings/purse/pool sync, scoreboard after
 * trades, trade rules for short or keeper-less squads, and simultaneous trade accepts.
 * Test DB only (enforced by tests/setup/test-db-guard.ts).
 */
const fx = createAuctionFixture('wf');
const extraUserIds: string[] = [];
const userTokens = new Map<string, string>();
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
let seq = 0;

async function newUser(tag: string) {
  seq++;
  const res = await registerUser({
    email: `wf_${tag}_${seq}_${stamp}@fixture.test`,
    username: `wf${tag}${seq}${stamp}`.slice(0, 20),
    password: 'Password123!',
  });
  extraUserIds.push(res.user.id);
  userTokens.set(res.user.id, res.token);
  return res.user.id;
}

async function cleanupTrades(roomId: string) {
  await prisma.tradePlayerTransfer.deleteMany({ where: { transaction: { roomId } } });
  await prisma.tradeTransaction.deleteMany({ where: { roomId } });
  await prisma.tradeOfferPlayer.deleteMany({ where: { tradeOffer: { roomId } } });
  await prisma.tradeOfferVersion.deleteMany({ where: { tradeOffer: { roomId } } });
  await prisma.tradeOffer.deleteMany({ where: { roomId } });
  await prisma.tradingWindow.deleteMany({ where: { roomId } });
  await prisma.finalLineupPlayer.deleteMany({ where: { lineup: { team: { roomId } } } });
  await prisma.finalLineup.deleteMany({ where: { team: { roomId } } });
}

afterAll(async () => {
  for (const roomId of fx.roomIds) await cleanupTrades(roomId);
  await fx.cleanup();
  await prisma.session.deleteMany({ where: { userId: { in: extraUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
});

describe('1. Room status shortcuts', () => {
  it('rejects AUCTION_READY â†’ AUCTION_ACTIVE as a plain status change (the auction starts on its own)', async () => {
    const arena = await fx.setupArena({ start: false });
    await expect(updateRoomStatus(arena.adminId, arena.roomId, RoomStatus.AUCTION_ACTIVE)).rejects.toThrow(
      /starts on its own/
    );
    const room = await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } });
    expect(room.status).toBe(RoomStatus.AUCTION_READY);
    // The legitimate step back is still available.
    await updateRoomStatus(arena.adminId, arena.roomId, RoomStatus.REGISTRATION_CLOSED);
  });

  it('rejects AUCTION_ACTIVE â†’ TRADING as a plain status change (trading starts automatically)', async () => {
    const arena = await fx.setupArena();
    await expect(updateRoomStatus(arena.adminId, arena.roomId, RoomStatus.TRADING)).rejects.toThrow(/Trading starts automatically when the auction ends/);
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(auction.status).not.toBe(AuctionStatus.AUCTION_COMPLETED);
  });
});

describe('2. Settings changes keep teams and pool in sync', () => {
  let roomId: string;
  let adminId: string;

  beforeAll(async () => {
    adminId = await newUser('ad');
    const aId = await newUser('a');
    const room = await createRoom(adminId, {
      name: 'WF Settings Room',
      visibility: RoomVisibility.PRIVATE,
      initialPurse: 100,
      squadSize: 15,
      minPlayers: 11,
      maxPlayers: 18,
      playersPerRound: 4,
    } as any);
    roomId = room.id;
    fx.roomIds.push(roomId);
    await joinRoomByCode(aId, room.code);
    await createTeam(aId, roomId, { name: `WF Team ${stamp}` });
    await generateRoomAuctionPool(roomId, { totalRounds: 2 } as any);
  }, 60_000);

  it('rejects min > target or target > max (service-level validation)', async () => {
    expect(() => assertSquadSizeRules(16, 15, 18)).toThrow();
    expect(() => assertSquadSizeRules(11, 19, 18)).toThrow();
    expect(() => assertSquadSizeRules(11, 15, 18)).not.toThrow();
    await expect(updateRoomSettings(adminId, roomId, { minPlayers: 17 } as any)).rejects.toThrow();
    const s = await prisma.roomSettings.findUniqueOrThrow({ where: { roomId } });
    expect(s.minPlayers).toBe(11);
  });

  it('changing the purse updates existing teams and keeps pool prices at the catalog price', async () => {
    await updateRoomSettings(adminId, roomId, { initialPurse: 200 } as any);

    const teams = await prisma.team.findMany({ where: { roomId } });
    expect(teams.length).toBeGreaterThan(0);
    for (const t of teams) {
      expect(t.purse).toBe(200);
      expect(t.initialPurse).toBe(200);
    }

    const pool = await prisma.roomAuctionPlayer.findMany({ where: { roomId }, include: { player: true } });
    expect(pool.length).toBeGreaterThan(0);
    for (const ap of pool) {
      expect(ap.basePriceSnapshot).toBe(ap.player.basePrice);
    }
  });

  it('refuses purse, squad target and mode changes once the pool is locked', async () => {
    await prisma.roomSettings.update({ where: { roomId }, data: { isPoolLocked: true } });
    await expect(updateRoomSettings(adminId, roomId, { initialPurse: 150 } as any)).rejects.toThrow(/locked/);
    const teams = await prisma.team.findMany({ where: { roomId } });
    for (const t of teams) expect(t.purse).toBe(200);
    // Other settings can still change.
    await updateRoomSettings(adminId, roomId, { baseCountdownSeconds: 20 } as any);
  });
});

describe('2b. Every lot opens at the price the catalog shows', () => {
  for (const auctionMode of [AuctionMode.RUSH, AuctionMode.FINANCIAL_STRATEGY, null]) {
    it(`${auctionMode ?? 'legacy'} room: pool, lots and the auction screen use each player's catalog price`, async () => {
      const arena = await fx.setupArena({ auctionMode });

      const pool = await prisma.roomAuctionPlayer.findMany({ where: { roomId: arena.roomId }, include: { player: true } });
      expect(pool.length).toBeGreaterThan(0);
      for (const ap of pool) expect(ap.basePriceSnapshot).toBe(ap.player.basePrice);

      const lots = await prisma.auctionLot.findMany({ where: { roomId: arena.roomId }, include: { player: true } });
      expect(lots.length).toBeGreaterThan(0);
      for (const lot of lots) expect(lot.basePrice).toBe(lot.player.basePrice);

      // What the auction screen shows as "Base Auction Price" and "Catalog Price".
      const snap = await getAuctionSnapshot(arena.roomId);
      expect(snap!.currentLot!.basePrice).toBe(snap!.currentLot!.player.basePrice);
    });
  }

  it('prices do not scale with the purse or squad target (default pool draw)', async () => {
    const adminId = await newUser('cp');
    const room = await createRoom(adminId, {
      name: 'WF Catalog Price Room',
      visibility: RoomVisibility.PRIVATE,
      initialPurse: 150,
      squadSize: 16,
      minPlayers: 11,
      maxPlayers: 18,
      auctionMode: AuctionMode.RUSH,
    } as any);
    fx.roomIds.push(room.id);
    await generateRoomAuctionPool(room.id);

    const pool = await prisma.roomAuctionPlayer.findMany({ where: { roomId: room.id }, include: { player: true } });
    expect(pool.length).toBeGreaterThan(0);
    for (const ap of pool) expect(ap.basePriceSnapshot).toBe(ap.player.basePrice);
  }, 60_000);
});

describe('3. Scoreboard reflects current squads after a trade', () => {
  it('a player bought by A and traded to B counts for B only', async () => {
    const arena = await fx.setupArena();
    const { lot, price } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);
    await finalizeCurrentLot(arena.roomId);

    const soldPlayerId = lot.playerId;
    // Simulate the executed trade's squad move (A â†’ B).
    await prisma.squad.delete({ where: { teamId_playerId: { teamId: arena.bidderA.teamId, playerId: soldPlayerId } } });
    await prisma.squad.create({
      data: {
        teamId: arena.bidderB.teamId,
        playerId: soldPlayerId,
        purchasePrice: price,
        acquiredVia: AcquisitionType.TRADE,
      },
    });

    const snap = await getAuctionSnapshot(arena.roomId);
    const a = snap!.teams.find((t) => t.teamId === arena.bidderA.teamId)!;
    const b = snap!.teams.find((t) => t.teamId === arena.bidderB.teamId)!;
    expect(a.playersCount).toBe(0);
    expect(b.playersCount).toBe(1);
    expect(b.purchasedPlayers.map((p) => p.id)).toContain(soldPlayerId);
  }, 60_000);
});

describe('4. Trade rules for short squads, keeper-less squads, and simultaneous accepts', () => {
  let roomId: string;
  let adminId: string;
  let capA: string;
  let capB: string;
  let teamA: string;
  let teamB: string;
  const aPlayers: string[] = [];
  const bPlayers: string[] = [];
  let bGk: string;

  beforeAll(async () => {
    adminId = await newUser('tad');
    capA = await newUser('ta');
    capB = await newUser('tb');
    const room = await prisma.room.create({
      data: {
        code: `WF${stamp.slice(-6)}`,
        name: 'WF Trade Room',
        adminId,
        status: RoomStatus.TRADING,
        settings: { create: { initialPurse: 100, squadSize: 15, minPlayers: 11, maxPlayers: 18, tradingDurationMinutes: 15 } },
        members: {
          create: [
            { userId: adminId, role: 'ADMIN' },
            { userId: capA, role: 'MEMBER' },
            { userId: capB, role: 'MEMBER' },
          ],
        },
      },
    });
    roomId = room.id;
    fx.roomIds.push(roomId);
    teamA = (await prisma.team.create({
      data: { roomId, name: `WF Alpha ${stamp}`, captainId: capA, purse: 5, members: { create: [{ userId: capA, role: 'CAPTAIN' }] } },
    })).id;
    teamB = (await prisma.team.create({
      data: { roomId, name: `WF Bravo ${stamp}`, captainId: capB, purse: 5, members: { create: [{ userId: capB, role: 'CAPTAIN' }] } },
    })).id;

    // Team A: 4 outfield players, no goalkeeper (like a squad that ran out of money).
    // Team B: 1 goalkeeper + 4 outfield players. Both are below the 11-player minimum.
    const outfield = await prisma.player.findMany({
      where: { primaryPosition: { in: [PlayerPosition.CB, PlayerPosition.CMF, PlayerPosition.CF] } },
      take: 8,
      orderBy: { id: 'asc' },
    });
    const gk = await prisma.player.findFirstOrThrow({ where: { primaryPosition: PlayerPosition.GK }, orderBy: { id: 'asc' } });
    bGk = gk.id;
    outfield.slice(0, 4).forEach((p) => aPlayers.push(p.id));
    outfield.slice(4, 8).forEach((p) => bPlayers.push(p.id));
    await prisma.squad.createMany({
      data: [
        ...aPlayers.map((playerId) => ({ teamId: teamA, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
        { teamId: teamB, playerId: bGk, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION },
        ...bPlayers.map((playerId) => ({ teamId: teamB, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
      ],
    });
    await openTradingForTest(roomId);
  }, 60_000);

  it('a below-minimum, keeper-less team can make a 1-for-1 swap', async () => {
    const offer = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aPlayers[0]],
      requestedPlayerIds: [bPlayers[0]],
    } as any);
    expect(offer.status).toBe(TradeStatus.PENDING);
    await prisma.tradeOffer.update({ where: { id: offer.id }, data: { status: TradeStatus.WITHDRAWN } });
  });

  it('a below-minimum team can still receive its first goalkeeper', async () => {
    // B needs a spare keeper so that giving one away leaves it with a goalkeeper.
    const spareGk = await prisma.player.findFirstOrThrow({
      where: { primaryPosition: PlayerPosition.GK, id: { not: bGk } },
      orderBy: { id: 'asc' },
    });
    await prisma.squad.create({ data: { teamId: teamB, playerId: spareGk.id, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION } });
    const offer = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aPlayers[1]],
      requestedPlayerIds: [bGk],
    } as any);
    expect(offer.status).toBe(TradeStatus.PENDING);
    await prisma.tradeOffer.update({ where: { id: offer.id }, data: { status: TradeStatus.WITHDRAWN } });
    await prisma.squad.delete({ where: { teamId_playerId: { teamId: teamB, playerId: spareGk.id } } });
  });

  it('still rejects a trade that shrinks a below-minimum squad further', async () => {
    await expect(
      createTradeProposal(capA, roomId, teamA, {
        receiverTeamId: teamB,
        offeredPlayerIds: [aPlayers[0], aPlayers[1]],
        requestedPlayerIds: [bPlayers[0]],
      } as any)
    ).rejects.toThrow(/below minimum/);
  });

  it('still rejects a team giving away its only goalkeeper', async () => {
    await expect(
      createTradeProposal(capB, roomId, teamB, {
        receiverTeamId: teamA,
        offeredPlayerIds: [bGk],
        requestedPlayerIds: [aPlayers[2]],
      } as any)
    ).rejects.toThrow(/goalkeeper/);
  });

  it('simultaneous accepts by both captains: the proposer is refused, the trade executes exactly once', async () => {
    const offer = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aPlayers[3]],
      requestedPlayerIds: [bPlayers[3]],
    } as any);

    // The proposer agreed by proposing, so only the other captain's accept counts.
    const [byProposer, byReceiver] = await Promise.allSettled([
      acceptTradeOffer(capA, offer.id, 1),
      acceptTradeOffer(capB, offer.id, 1),
    ]);
    expect(byProposer.status).toBe('rejected');
    if (byReceiver.status === 'rejected') throw byReceiver.reason;
    expect(byReceiver.value.executed).toBe(true);

    const final = await prisma.tradeOffer.findUniqueOrThrow({ where: { id: offer.id } });
    expect(final.status).toBe(TradeStatus.EXECUTED);
    expect(final.senderAccepted && final.receiverAccepted).toBe(true);
    expect(await prisma.tradeTransaction.count({ where: { tradeOfferId: offer.id } })).toBe(1);
    expect(await prisma.squad.count({ where: { teamId: teamB, playerId: aPlayers[3] } })).toBe(1);
    expect(await prisma.squad.count({ where: { teamId: teamA, playerId: bPlayers[3] } })).toBe(1);
  }, 30_000);
});

describe('5. Squad rules are rechecked when a trade executes', () => {
  let roomId: string;
  let adminId: string;
  let capA: string;
  let capB: string;
  let teamA: string;
  let teamB: string;
  const aOut: string[] = [];
  const bOut: string[] = [];
  let gk1: string;
  let gk2: string;

  /** Team B starts with two goalkeepers; each offer below sends one of them to Team A. */
  beforeAll(async () => {
    adminId = await newUser('rad');
    capA = await newUser('ra');
    capB = await newUser('rb');
    const room = await prisma.room.create({
      data: {
        code: `WR${stamp.slice(-6)}`,
        name: 'WF Recheck Room',
        adminId,
        status: RoomStatus.TRADING,
        settings: { create: { initialPurse: 100, squadSize: 15, minPlayers: 11, maxPlayers: 18, tradingDurationMinutes: 15 } },
        members: {
          create: [
            { userId: adminId, role: 'ADMIN' },
            { userId: capA, role: 'MEMBER' },
            { userId: capB, role: 'MEMBER' },
          ],
        },
      },
    });
    roomId = room.id;
    fx.roomIds.push(roomId);
    teamA = (await prisma.team.create({
      data: { roomId, name: `WR Alpha ${stamp}`, captainId: capA, purse: 5, members: { create: [{ userId: capA, role: 'CAPTAIN' }] } },
    })).id;
    teamB = (await prisma.team.create({
      data: { roomId, name: `WR Bravo ${stamp}`, captainId: capB, purse: 5, members: { create: [{ userId: capB, role: 'CAPTAIN' }] } },
    })).id;

    const outfield = await prisma.player.findMany({
      where: { primaryPosition: { in: [PlayerPosition.CB, PlayerPosition.CMF, PlayerPosition.CF] } },
      take: 8,
      orderBy: { id: 'desc' },
    });
    const gks = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.GK }, take: 2, orderBy: { id: 'desc' } });
    [gk1, gk2] = [gks[0].id, gks[1].id];
    outfield.slice(0, 4).forEach((p) => aOut.push(p.id));
    outfield.slice(4, 8).forEach((p) => bOut.push(p.id));
    await prisma.squad.createMany({
      data: [
        ...aOut.map((playerId) => ({ teamId: teamA, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
        { teamId: teamB, playerId: gk1, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamB, playerId: gk2, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION },
        ...bOut.map((playerId) => ({ teamId: teamB, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
      ],
    });
    await openTradingForTest(roomId);
  }, 60_000);

  async function proposeKeeperFor(aPlayer: string, keeper: string) {
    return createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aPlayer],
      requestedPlayerIds: [keeper],
    } as any);
  }

  it('a proposal that became invalid after another trade is aborted at accept, with no transfer', async () => {
    // Both are valid when proposed: B has two keepers and gives one away in each.
    const first = await proposeKeeperFor(aOut[0], gk1);
    const second = await proposeKeeperFor(aOut[1], gk2);

    const done = await acceptTradeOffer(capB, first.id, 1);
    expect(done.executed).toBe(true);

    // B now has a single keeper; executing `second` would leave it with none.
    await expect(acceptTradeOffer(capB, second.id, 1)).rejects.toThrow(/Execution aborted: .*goalkeeper/);

    expect(await prisma.squad.count({ where: { teamId: teamB, playerId: gk2 } })).toBe(1);
    expect(await prisma.squad.count({ where: { teamId: teamA, playerId: aOut[1] } })).toBe(1);
    expect(await prisma.tradeTransaction.count({ where: { tradeOfferId: second.id } })).toBe(0);
    // The offer that can no longer go through is expired, not left PENDING with both accepts.
    const s = await prisma.tradeOffer.findUniqueOrThrow({ where: { id: second.id } });
    expect(s.status).toBe(TradeStatus.EXPIRED);
    // Accepting it again is refused as a closed offer.
    await expect(acceptTradeOffer(capB, second.id, 1)).rejects.toThrow(/status "EXPIRED"/);
  }, 30_000);

  it('two offers that are only invalid together cannot both execute when accepted at the same time', async () => {
    // Give B its second keeper back (direct seed), so both new offers are valid on their own.
    await prisma.squad.delete({ where: { teamId_playerId: { teamId: teamA, playerId: gk1 } } });
    await prisma.squad.create({ data: { teamId: teamB, playerId: gk1, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION } });
    await prisma.tradeOffer.updateMany({
      where: { roomId, status: { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] } },
      data: { status: TradeStatus.WITHDRAWN },
    });

    const x = await proposeKeeperFor(aOut[2], gk1);
    const y = await proposeKeeperFor(aOut[3], gk2);

    const results = await Promise.allSettled([acceptTradeOffer(capB, x.id, 1), acceptTradeOffer(capB, y.id, 1)]);
    const executed = results.filter((r) => r.status === 'fulfilled' && r.value.executed);
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(executed).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason?.message)).toMatch(/Execution aborted: .*goalkeeper/);

    const statuses = (await prisma.tradeOffer.findMany({ where: { id: { in: [x.id, y.id] } } })).map((o) => o.status).sort();
    expect(statuses).toEqual([TradeStatus.EXECUTED, TradeStatus.EXPIRED].sort());

    const bKeepers = await prisma.squad.count({
      where: { teamId: teamB, player: { primaryPosition: PlayerPosition.GK } },
    });
    expect(bKeepers).toBe(1);
  }, 30_000);

  it('the accept route answers 409 with the expired offer when the trade can no longer go through', async () => {
    // B is down to one keeper (from the previous test); this offer was valid while it had two.
    const bKeeper = await prisma.squad.findFirstOrThrow({
      where: { teamId: teamB, player: { primaryPosition: PlayerPosition.GK } },
    });
    const aPlayer = await prisma.squad.findFirstOrThrow({
      where: { teamId: teamA, player: { primaryPosition: { not: PlayerPosition.GK } } },
    });
    // Seed a second keeper on B so the proposal is valid, then take it away again before accepting.
    const extraGk = await prisma.player.findFirstOrThrow({
      where: { primaryPosition: PlayerPosition.GK, id: { notIn: [gk1, gk2] } },
      orderBy: { id: 'desc' },
    });
    await prisma.squad.create({ data: { teamId: teamB, playerId: extraGk.id, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION } });
    const offer = await proposeKeeperFor(aPlayer.playerId, bKeeper.playerId);
    await prisma.squad.delete({ where: { teamId_playerId: { teamId: teamB, playerId: extraGk.id } } });

    const code = (await prisma.room.findUniqueOrThrow({ where: { id: roomId } })).code;
    const res = await acceptRoute(
      new NextRequest(`http://localhost/api/rooms/${code}/trading/offers/${offer.id}/accept`, {
        method: 'POST',
        headers: { cookie: `arena_token=${userTokens.get(capB)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ versionNumber: 1 }),
      }),
      { params: { code, id: offer.id } }
    );
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.expired).toBe(true);
    expect(body.offer.status).toBe(TradeStatus.EXPIRED);
    expect(body.error).toMatch(/goalkeeper.*expired/);
  }, 30_000);
});

describe('6. Trading REST routes announce their changes to the room', () => {
  type Sent = { channel: string; event: string; payload: any };
  const sent: Sent[] = [];
  const fakeIo = {
    to: (channel: string) => ({ emit: (event: string, payload: any) => sent.push({ channel, event, payload }) }),
  };
  const g = globalThis as unknown as { __socketIO?: unknown };
  let previousIo: unknown;

  let roomId: string;
  let code: string;
  let adminId: string;
  let capA: string;
  let capB: string;
  let teamA: string;
  let teamB: string;
  const aOut: string[] = [];
  const bOut: string[] = [];

  beforeAll(async () => {
    previousIo = g.__socketIO;
    g.__socketIO = fakeIo;

    adminId = await newUser('nad');
    capA = await newUser('na');
    capB = await newUser('nb');
    const room = await prisma.room.create({
      data: {
        code: `WN${stamp.slice(-6)}`,
        name: 'WF Announce Room',
        adminId,
        status: RoomStatus.TRADING,
        settings: { create: { initialPurse: 100, squadSize: 15, minPlayers: 11, maxPlayers: 18, tradingDurationMinutes: 15 } },
        members: {
          create: [
            { userId: adminId, role: 'ADMIN' },
            { userId: capA, role: 'MEMBER' },
            { userId: capB, role: 'MEMBER' },
          ],
        },
      },
    });
    roomId = room.id;
    code = room.code;
    fx.roomIds.push(roomId);
    teamA = (await prisma.team.create({
      data: { roomId, name: `WN Alpha ${stamp}`, captainId: capA, purse: 5, members: { create: [{ userId: capA, role: 'CAPTAIN' }] } },
    })).id;
    teamB = (await prisma.team.create({
      data: { roomId, name: `WN Bravo ${stamp}`, captainId: capB, purse: 5, members: { create: [{ userId: capB, role: 'CAPTAIN' }] } },
    })).id;
    const outfield = await prisma.player.findMany({
      where: { primaryPosition: { in: [PlayerPosition.CB, PlayerPosition.CMF, PlayerPosition.CF] } },
      take: 8,
      skip: 10,
      orderBy: { id: 'asc' },
    });
    aOut.push(outfield[0].id, outfield[1].id, outfield[4].id, outfield[5].id);
    bOut.push(outfield[2].id, outfield[3].id, outfield[6].id, outfield[7].id);
    await prisma.squad.createMany({
      data: [
        ...aOut.map((playerId) => ({ teamId: teamA, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
        ...bOut.map((playerId) => ({ teamId: teamB, playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
      ],
    });
    await openTradingForTest(roomId);
  }, 60_000);

  afterAll(() => {
    g.__socketIO = previousIo;
  });

  async function acceptViaRoute(userId: string, offerId: string) {
    const res = await acceptRoute(
      new NextRequest(`http://localhost/api/rooms/${code}/trading/offers/${offerId}/accept`, {
        method: 'POST',
        headers: { cookie: `arena_token=${userTokens.get(userId)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ versionNumber: 1 }),
      }),
      { params: { code, id: offerId } }
    );
    return { status: res.status, body: await res.json() };
  }

  it('a one-sided accept sends trade:accepted to the room', async () => {
    const offer = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aOut[0]],
      requestedPlayerIds: [bOut[0]],
    } as any);
    // Undo the proposer's implicit acceptance so the next accept is the first one.
    await prisma.tradeOffer.update({ where: { id: offer.id }, data: { senderAccepted: false } });
    await prisma.tradeOfferVersion.updateMany({ where: { tradeOfferId: offer.id }, data: { senderAccepted: false } });

    sent.length = 0;
    const r = await acceptViaRoute(capB, offer.id);
    expect(r.status).toBe(200);
    expect(r.body.executed).toBe(false);
    expect(sent.map((m) => m.event)).toEqual(['trade:accepted']);
    expect(sent[0].channel).toBe(`room_trading:${roomId}`);
    expect(sent[0].payload.id).toBe(offer.id);
  });

  it('the accept that completes the trade sends trade:executed and trade:ownership-updated', async () => {
    const offer = await prisma.tradeOffer.findFirstOrThrow({ where: { roomId, status: TradeStatus.PENDING } });
    // Give the proposer back its implicit acceptance: the other captain's accept completes the trade.
    await prisma.tradeOffer.update({ where: { id: offer.id }, data: { senderAccepted: true } });
    await prisma.tradeOfferVersion.updateMany({ where: { tradeOfferId: offer.id }, data: { senderAccepted: true } });
    sent.length = 0;
    const r = await acceptViaRoute(capB, offer.id);
    expect(r.status).toBe(200);
    expect(r.body.executed).toBe(true);
    expect(sent.map((m) => m.event)).toEqual(['trade:executed', 'trade:ownership-updated']);
    expect(sent.every((m) => m.channel === `room_trading:${roomId}`)).toBe(true);
    expect(sent[0].payload.transaction.tradeOfferId).toBe(offer.id);
    expect(sent[1].payload).toEqual({ roomId });
  });

  it('a refused accept sends nothing to the room', async () => {
    const offer = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aOut[1]],
      requestedPlayerIds: [bOut[1]],
    } as any);
    sent.length = 0;
    // A wrong version is refused before anything changes.
    const res = await acceptRoute(
      new NextRequest(`http://localhost/api/rooms/${code}/trading/offers/${offer.id}/accept`, {
        method: 'POST',
        headers: { cookie: `arena_token=${userTokens.get(capB)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ versionNumber: 99 }),
      }),
      { params: { code, id: offer.id } }
    );
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('an execution already announced by the other accept is not announced twice', () => {
    sent.length = 0;
    announceAcceptResult(fakeIo as any, { offer: { roomId } as any, executed: true });
    expect(sent).toHaveLength(0);
  });

  async function callRoute(handler: (req: NextRequest, ctx: any) => Promise<Response>, path: string, userId: string, params: Record<string, string>, payload?: unknown) {
    const res = await handler(
      new NextRequest(`http://localhost${path}`, {
        method: 'POST',
        headers: {
          cookie: `arena_token=${userTokens.get(userId)}`,
          ...(payload !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }),
      { params }
    );
    return { status: res.status, body: await res.json() };
  }

  function expectNeutral(payload: any) {
    expect(payload.canAccept).toBe(false);
    expect(payload.canCounter).toBe(false);
    expect(payload.canReject).toBe(false);
    expect(payload.canWithdraw).toBe(false);
  }

  it('propose, counter, withdraw and reject each send their event, with no viewer buttons', async () => {
    const base = `/api/rooms/${code}/trading/offers`;

    sent.length = 0;
    const created = await callRoute(proposeRoute, base, capA, { code }, {
      senderTeamId: teamA,
      receiverTeamId: teamB,
      offeredPlayerIds: [aOut[2]],
      requestedPlayerIds: [bOut[2]],
    });
    expect(created.body.error ?? null).toBeNull();
    expect(created.status).toBe(200);
    // The proposer's own copy keeps its buttons (it may withdraw)…
    expect(created.body.offer.canWithdraw).toBe(true);
    // …but the room copy carries none.
    expect(sent.map((m) => m.event)).toEqual(['trade:new-offer']);
    expect(sent[0].channel).toBe(`room_trading:${roomId}`);
    expectNeutral(sent[0].payload);
    const offerId = created.body.offer.id;

    sent.length = 0;
    // B counters: "offered" is the countering team's own players.
    const countered = await callRoute(counterRoute, `${base}/${offerId}/counter`, capB, { code, id: offerId }, {
      offeredPlayerIds: [bOut[3]],
      requestedPlayerIds: [aOut[2]],
    });
    expect(countered.body.error ?? null).toBeNull();
    expect(countered.status).toBe(200);
    expect(sent.map((m) => m.event)).toEqual(['trade:counteroffer']);
    expect(sent[0].payload.proposingTeamId).toBe(teamB);
    expectNeutral(sent[0].payload);

    sent.length = 0;
    const withdrawn = await callRoute(withdrawRoute, `${base}/${offerId}/withdraw`, capB, { code, id: offerId });
    expect(withdrawn.status).toBe(200);
    expect(sent.map((m) => m.event)).toEqual(['trade:withdrawn']);
    expect(sent[0].payload.status).toBe(TradeStatus.WITHDRAWN);

    const second = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aOut[3]],
      requestedPlayerIds: [bOut[2]],
    } as any);
    sent.length = 0;
    const rejected = await callRoute(rejectRoute, `${base}/${second.id}/reject`, capB, { code, id: second.id });
    expect(rejected.status).toBe(200);
    expect(sent.map((m) => m.event)).toEqual(['trade:rejected']);
    expect(sent[0].payload.status).toBe(TradeStatus.REJECTED);
    expectNeutral(sent[0].payload);
  });

  it('accept announcements carry no buttons either', async () => {
    const offer = await createTradeProposal(capA, roomId, teamA, {
      receiverTeamId: teamB,
      offeredPlayerIds: [aOut[3]],
      requestedPlayerIds: [bOut[3]],
    } as any);
    await prisma.tradeOffer.update({ where: { id: offer.id }, data: { senderAccepted: false } });
    await prisma.tradeOfferVersion.updateMany({ where: { tradeOfferId: offer.id }, data: { senderAccepted: false } });
    sent.length = 0;
    await acceptViaRoute(capB, offer.id);
    expect(sent.map((m) => m.event)).toEqual(['trade:accepted']);
    expectNeutral(sent[0].payload);
    await prisma.tradeOffer.update({ where: { id: offer.id }, data: { status: TradeStatus.WITHDRAWN } });
  });

  it('hand window actions are refused for everyone (admin included) and send nothing', async () => {
    const path = `/api/rooms/${code}/trading/window`;
    const before = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId } });
    sent.length = 0;
    for (const [userId, action] of [
      [adminId, 'pause'],
      [adminId, 'close'],
      [adminId, 'open'],
      [capA, 'pause'],
    ] as const) {
      const refused = await callRoute(windowRoute, path, userId, { code }, { action });
      expect(refused.status).toBe(403);
    }
    expect(sent).toHaveLength(0);
    const after = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId } });
    expect(after.status).toBe(before.status);
    expect(after.closesAt).toEqual(before.closesAt);
  });
});

