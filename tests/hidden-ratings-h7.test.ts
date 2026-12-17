import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import { NextRequest, NextResponse } from 'next/server';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../src/lib/prisma';
import { Formation, LineupStatus, PlayerPosition, TradingWindowStatus } from '@prisma/client';
import { getAuctionSnapshot, finalizeCurrentLot, advanceAuction } from '../src/modules/auction/auction-state.service';
import { getPlayers, MAX_PLAYER_PAGE_SIZE } from '../src/modules/players/service';
import { generateLineupSuggestion } from '../src/modules/lineup/lineup-suggestion.service';
import { saveLineupDraft, submitFinalLineup, lockTeamLineup } from '../src/modules/lineup/lineup.service';
import { acceptTradeOffer } from '../src/modules/trading/trade-execution.service';
import { getRoomTradeHistory } from '../src/modules/trading/trade-history.service';
import { prepareMatchSimulation, saveMatchResult } from '../src/modules/simulation/match-simulator.service';
import { getTournamentSnapshot } from '../src/modules/tournament/tournament-lifecycle.service';
import { setLiveMatch, getLiveMatch, clearLiveMatch } from '../src/modules/tournament/live-match.store';
import { initSocketServer } from '../src/server/socket';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { createAuctionFixture, Arena } from './setup/auction-fixture';

import { GET as getPlayersRoute } from '../src/app/api/players/route';
import { GET as getPlayerRoute } from '../src/app/api/players/[id]/route';
import { GET as getLineupRoute } from '../src/app/api/rooms/[code]/teams/[teamId]/lineup/route';
import { GET as getMatchRoute } from '../src/app/api/rooms/[code]/tournament/matches/[id]/route';
import { GET as getAuctionStateRoute } from '../src/app/api/rooms/[code]/auction/state/route';
import { GET as getTradeHistoryRoute } from '../src/app/api/rooms/[code]/trading/history/route';

/**
 * H7: no player rating of any kind (overall, stats, position ratings, set-piece columns, price
 * tier) ever leaves the server in an API response or socket event, while the database values and
 * all internal calculations keep working. The lineup builder only gets the list of positions each
 * of the team's players can play. Test DB only.
 */

const HIDDEN_PLAYER_KEYS = [
  'overallRating',
  'performanceCategory',
  // Fields that once carried ratings to the pages.
  'keyStats',
  'positionRatings',
  'slotRating',
  // Raw stat, position-rating and set-piece columns.
  'finishing',
  'tackling',
  'speed',
  'offensiveAwareness',
  'gkReflexes',
  'ratingGK',
  'ratingCB',
  'ratingCF',
  'pkTaker',
  'captaincy',
  // Old attribute names.
  'pace',
  'shooting',
  'passing',
  'dribbling',
  'defending',
  'physical',
  'goalkeeperRating',
  'rating',
];

/** Returns the JSON paths of every forbidden key found anywhere in `value`. */
function findKeys(value: unknown, forbidden: string[], skipKeys: string[] = [], path = '$'): string[] {
  const found: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((v, i) => found.push(...findKeys(v, forbidden, skipKeys, `${path}[${i}]`)));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (skipKeys.includes(k)) continue;
      if (forbidden.includes(k)) found.push(`${path}.${k}`);
      found.push(...findKeys(v, forbidden, skipKeys, `${path}.${k}`));
    }
  }
  return found;
}
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

function request(path: string, token?: string) {
  return new NextRequest(`http://localhost${path}`, {
    method: 'GET',
    headers: token ? { cookie: `arena_token=${token}` } : {},
  });
}
async function call(handler: (req: NextRequest, ctx: any) => Promise<NextResponse>, path: string, params: any, token?: string) {
  const res = await handler(request(path, token), { params });
  return { status: res.status, body: await res.json() };
}

const fx = createAuctionFixture('h7');
const usedPlayerIds = new Set<string>();

/** Catalog players only (`player_…` ids), never the transient import-test players. */
async function pickPlayers(position: PlayerPosition, count: number) {
  const players = await prisma.player.findMany({
    where: { primaryPosition: position, id: { startsWith: 'player_', notIn: Array.from(usedPlayerIds) } },
    take: count,
    orderBy: { id: 'asc' },
  });
  if (players.length < count) throw new Error(`Not enough ${position} players in the test catalog`);
  players.forEach((p) => usedPlayerIds.add(p.id));
  return players;
}

/** Gives a team a complete 4-3-3-compatible squad of 14 (11 starters + 3 bench) via direct squad rows. */
async function buildSquad(teamId: string) {
  const groups: Array<[PlayerPosition, number]> = [
    [PlayerPosition.GK, 2],
    [PlayerPosition.LB, 1],
    [PlayerPosition.CB, 3],
    [PlayerPosition.RB, 1],
    [PlayerPosition.DMF, 1],
    [PlayerPosition.CMF, 2],
    [PlayerPosition.LWF, 1],
    [PlayerPosition.CF, 2],
    [PlayerPosition.RWF, 1],
  ];
  const ids: string[] = [];
  let price = 1;
  for (const [pos, n] of groups) {
    for (const p of await pickPlayers(pos, n)) {
      await prisma.squad.create({ data: { teamId, playerId: p.id, purchasePrice: price, acquiredVia: 'AUCTION' } });
      ids.push(p.id);
      price = price === 1 ? 3 : 1; // non-monotonic prices so price-order is not accidental
    }
  }
  return ids;
}

describe('H7 — hidden player ratings never leave the server', () => {
  let arena: Arena;
  let code: string;
  let httpServer: HttpServer;
  let io: SocketIOServer;
  let port: number;
  const sockets: ClientSocketType[] = [];

  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');

    arena = await fx.setupArena();
    code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    // Mark every pool player as used so direct squad rows never collide with auction lots.
    (await prisma.roomAuctionPlayer.findMany({ where: { roomId: arena.roomId }, select: { playerId: true } })).forEach((p) =>
      usedPlayerIds.add(p.playerId)
    );

    httpServer = createServer();
    io = initSocketServer(httpServer);
    await new Promise<void>((resolve) =>
      httpServer.listen(0, () => {
        const addr = httpServer.address();
        port = typeof addr === 'object' && addr ? addr.port : 4399;
        resolve();
      })
    );
  });

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    for (const r of fx.roomIds) stopLotTimer(r);
    await new Promise<void>((resolve) => io.close(() => resolve()));
    httpServer.close();
    await prisma.tradeOffer.deleteMany({ where: { roomId: { in: fx.roomIds } } });
    await prisma.tradingWindow.deleteMany({ where: { roomId: { in: fx.roomIds } } });
    await prisma.tournament.deleteMany({ where: { roomId: { in: fx.roomIds } } });
    await prisma.finalLineup.deleteMany({ where: { roomId: { in: fx.roomIds } } });
    await fx.cleanup();
  });

  // ---------------------------------------------------------------------------
  describe('1. players catalog', () => {
    it('ignores minRating/maxRating: identical results with and without them', async () => {
      const plain = await call(getPlayersRoute, '/api/players?limit=100', {});
      const filtered = await call(getPlayersRoute, '/api/players?limit=100&minRating=95&maxRating=99', {});
      expect(filtered.status).toBe(200);
      expect(filtered.body.total).toBe(plain.body.total);
      expect(filtered.body.players.map((p: any) => p.id)).toEqual(plain.body.players.map((p: any) => p.id));
    });

    it('orders by name (database collation), not by rating', async () => {
      const res = await call(getPlayersRoute, '/api/players?limit=100&search=a', {});
      const ids: string[] = res.body.players.map((p: any) => p.id);
      expect(ids.length).toBeGreaterThan(20);

      const expected = await prisma.player.findMany({
        where: { OR: [{ name: { contains: 'a', mode: 'insensitive' } }, { nationality: { contains: 'a', mode: 'insensitive' } }, { bio: { contains: 'a', mode: 'insensitive' } }] },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: 100,
        select: { id: true },
      });
      expect(ids).toEqual(expected.map((p) => p.id));

      const ratings = (await prisma.player.findMany({ where: { id: { in: ids } }, select: { id: true, overallRating: true } })).reduce(
        (m, p) => m.set(p.id, p.overallRating),
        new Map<string, number>()
      );
      const seq = ids.map((id) => ratings.get(id)!);
      const descending = seq.every((r, i) => i === 0 || seq[i - 1] >= r);
      expect(descending).toBe(false);
    });

    it('caps the page size at 100 and sanitizes bad limits', async () => {
      const huge = await call(getPlayersRoute, '/api/players?limit=100000', {});
      expect(huge.body.limit).toBe(MAX_PLAYER_PAGE_SIZE);
      expect(huge.body.players.length).toBeLessThanOrEqual(MAX_PLAYER_PAGE_SIZE);
      expect((await call(getPlayersRoute, '/api/players?limit=-5', {})).body.limit).toBe(50);
      expect((await call(getPlayersRoute, '/api/players?limit=abc', {})).body.limit).toBe(50);
      expect((await getPlayers({ limit: 5000 })).limit).toBe(MAX_PLAYER_PAGE_SIZE);
    });

    it('keeps the category filter working', async () => {
      const res = await call(getPlayersRoute, '/api/players?category=LEGEND&limit=100', {});
      expect(res.status).toBe(200);
      expect(res.body.players.length).toBeGreaterThan(0);
      const rows = await prisma.player.findMany({
        where: { id: { in: res.body.players.map((p: any) => p.id) } },
        select: { performanceCategory: true },
      });
      expect(rows.every((r) => r.performanceCategory === 'LEGEND')).toBe(true);
    });

    it('list and detail responses contain no hidden attributes', async () => {
      const list = await call(getPlayersRoute, '/api/players?limit=100', {});
      expect(findKeys(list.body, HIDDEN_PLAYER_KEYS)).toEqual([]);
      const id = list.body.players[0].id;
      const detail = await call(getPlayerRoute, `/api/players/${id}`, { id });
      expect(detail.status).toBe(200);
      expect(findKeys(detail.body, HIDDEN_PLAYER_KEYS)).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('2–3. lineup and match details', () => {
    let squadIds: string[];
    let submittedLineupId: string;

    it('2a. lineup GET has no hidden attributes, positional-count stats, and price/name bench order', async () => {
      squadIds = await buildSquad(arena.bidderA.teamId);
      const res = await call(
        getLineupRoute,
        `/api/rooms/${code}/teams/${arena.bidderA.teamId}/lineup`,
        { code, teamId: arena.bidderA.teamId },
        arena.bidderA.token
      );
      expect(res.status).toBe(200);
      const lineup = res.body.lineup;
      expect(findKeys(lineup, HIDDEN_PLAYER_KEYS, ['stats'])).toEqual([]);
      expect(lineup.stats).toEqual({ averageRating: 0, goalkeeperRating: 0, defensiveRating: 0, midfieldRating: 0, attackingRating: 0 });

      // Nobody in the XI yet: the bench is the whole squad, ordered by price desc then name.
      const bench = lineup.bench as Array<{ purchasePrice: number; name: string }>;
      expect(bench).toHaveLength(squadIds.length);
      const sorted = [...bench].sort((a, b) => b.purchasePrice - a.purchasePrice);
      expect(bench.map((b) => b.purchasePrice)).toEqual(sorted.map((b) => b.purchasePrice));

      // For eligibility the builder gets only where each player can play: positions, no numbers.
      for (const p of lineup.bench as Array<{ primaryPosition: PlayerPosition; playablePositions: unknown[] }>) {
        expect(p.playablePositions).toContain(p.primaryPosition);
        expect(p.playablePositions.every((x) => typeof x === 'string')).toBe(true);
      }
    });

    it('2b. save, submit and lock responses have no hidden attributes; ratings still drive validation and storage', async () => {
      const suggestion = await generateLineupSuggestion(arena.bidderA.teamId, Formation.F_433);
      expect(suggestion.assignments).toHaveLength(11); // suggestion still uses DB ratings internally

      const saved = await saveLineupDraft({
        userId: arena.bidderA.userId,
        teamId: arena.bidderA.teamId,
        formation: Formation.F_433,
        assignments: suggestion.assignments,
      });
      expect(findKeys(json(saved), HIDDEN_PLAYER_KEYS, ['stats'])).toEqual([]);
      expect(saved.stats).toEqual({ averageRating: 11, goalkeeperRating: 1, defensiveRating: 4, midfieldRating: 3, attackingRating: 3 });

      const submitted = await submitFinalLineup({
        userId: arena.bidderA.userId,
        teamId: arena.bidderA.teamId,
        formation: Formation.F_433,
        assignments: suggestion.assignments,
        expectedVersion: saved.version,
      });
      expect(submitted.isValid).toBe(true);
      expect(findKeys(json(submitted), HIDDEN_PLAYER_KEYS, ['stats'])).toEqual([]);
      submittedLineupId = submitted.id;

      const locked = await lockTeamLineup(arena.adminId, arena.bidderA.teamId);
      expect(locked.status).toBe(LineupStatus.LOCKED);
      expect(findKeys(json(locked), HIDDEN_PLAYER_KEYS, ['stats'])).toEqual([]);

      // Internal rating-based strength is still calculated and stored for simulation
      const stored = await prisma.finalLineup.findUniqueOrThrow({ where: { id: submittedLineupId } });
      expect(stored.averageRating).toBeGreaterThan(0);
      expect(stored.defensiveRating).toBeGreaterThan(0);
    });

    it('3. match details expose only public player/team fields (no purse, no lineup averages)', async () => {
      const tournament = await prisma.tournament.create({ data: { roomId: arena.roomId } });
      const scorer = squadIds[squadIds.length - 1];
      const match = await prisma.match.create({
        data: {
          tournamentId: tournament.id,
          roundNumber: 1,
          matchOrder: 1,
          homeTeamId: arena.bidderA.teamId,
          awayTeamId: arena.bidderB.teamId,
          homeScore: 2,
          awayScore: 1,
          status: 'SIMULATED',
          mvpPlayerId: scorer,
          events: {
            create: [{ minute: 12, eventType: 'GOAL', teamId: arena.bidderA.teamId, playerId: scorer, assistPlayerId: squadIds[0], description: 'Goal' }],
          },
          statistics: { create: { homeShots: 9, awayShots: 4 } },
        },
      });

      const res = await call(getMatchRoute, `/api/rooms/${code}/tournament/matches/${match.id}`, { code, id: match.id }, arena.adminToken);
      expect(res.status).toBe(200);
      const m = res.body.match;
      expect(findKeys(m, [...HIDDEN_PLAYER_KEYS, 'purse', 'initialPurse', 'basePrice', 'averageRating', 'defensiveRating', 'midfieldRating', 'attackingRating', 'captainId'])).toEqual([]);

      // Useful public data is still there
      expect(m.homeScore).toBe(2);
      expect(m.awayScore).toBe(1);
      expect(m.winnerTeamId).toBe(arena.bidderA.teamId);
      expect(m.homeTeam.name).toBeTruthy();
      expect(m.homeTeam.finalLineup.players).toHaveLength(11);
      expect(m.homeTeam.finalLineup.players[0].player.name).toBeTruthy();
      expect(m.events[0].player.name).toBeTruthy();
      expect(m.mvpPlayer.id).toBe(scorer);
      expect(m.statistics.homeShots).toBe(9);
    });

    it('3b. a live match and its stored replay carry no ratings (match-started, snapshot, match-simulated, match route)', async () => {
      // Both teams need an eleven to play: give the second team one too.
      await buildSquad(arena.bidderB.teamId);
      const suggestion = await generateLineupSuggestion(arena.bidderB.teamId, Formation.F_442);
      const saved = await saveLineupDraft({
        userId: arena.bidderB.userId,
        teamId: arena.bidderB.teamId,
        formation: Formation.F_442,
        assignments: suggestion.assignments,
      });
      await submitFinalLineup({
        userId: arena.bidderB.userId,
        teamId: arena.bidderB.teamId,
        formation: Formation.F_442,
        assignments: suggestion.assignments,
        expectedVersion: saved.version,
      });

      const tournament = await prisma.tournament.findFirstOrThrow({ where: { roomId: arena.roomId } });
      const match = await prisma.match.create({
        data: {
          tournamentId: tournament.id,
          roundNumber: 2,
          matchOrder: 1,
          homeTeamId: arena.bidderB.teamId,
          awayTeamId: arena.bidderA.teamId,
          seed: 'h7-replay',
        },
      });

      // Worked out from both elevens' ratings, then shown live: tournament:match-started sends
      // { live }, and the snapshot carries the same entry while it plays.
      const prepared = await prepareMatchSimulation(match.id);
      const { id: matchId, tournamentId: _t, ...meta } = prepared.match;
      setLiveMatch(arena.roomId, { matchId, ...meta }, prepared.result.replay);
      try {
        const live = getLiveMatch(arena.roomId)!;
        expect(live.matchId).toBe(match.id);
        expect(live.replay.entries.length).toBeGreaterThan(30);
        expect(findKeys(json({ live }), HIDDEN_PLAYER_KEYS)).toEqual([]);
        const during = await getTournamentSnapshot(code);
        expect(during.live?.matchId).toBe(match.id);
        expect(findKeys(json(during), HIDDEN_PLAYER_KEYS)).toEqual([]);
      } finally {
        clearLiveMatch(arena.roomId);
      }

      // At full time tournament:match-simulated sends the snapshot and the match's entry in it.
      await saveMatchResult(prepared);
      const after = await getTournamentSnapshot(code);
      expect(after.live ?? null).toBeNull();
      const entry = after.matches.find((x) => x.id === match.id)!;
      expect(entry.status).toBe('SIMULATED');
      expect(findKeys(json({ match: entry, snapshot: after }), HIDDEN_PLAYER_KEYS)).toEqual([]);

      // The match route returns the stored replay. Per-match performance is `matchRating`
      // (worked out from what happened in the game), never a player's hidden rating.
      const res = await call(getMatchRoute, `/api/rooms/${code}/tournament/matches/${match.id}`, { code, id: match.id }, arena.adminToken);
      expect(res.status).toBe(200);
      const m = res.body.match;
      expect(m.replay.score).toEqual([m.homeScore, m.awayScore]);
      expect(m.replay.players).toHaveLength(22);
      expect(m.replay.players.every((p: { matchRating: unknown }) => typeof p.matchRating === 'number')).toBe(true);
      expect(findKeys(m, [...HIDDEN_PLAYER_KEYS, 'purse', 'initialPurse', 'basePrice', 'averageRating', 'defensiveRating', 'midfieldRating', 'attackingRating'])).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('4. auction scoreboard', () => {
    it('snapshot (service + REST) has no overallRating/category for purchased players or last purchase', async () => {
      const a = await fx.setupArena();
      const c = (await prisma.room.findUniqueOrThrow({ where: { id: a.roomId } })).code;
      await fx.bidOpening(a, 'A');
      await finalizeCurrentLot(a.roomId);
      await advanceAuction(a.roomId);

      const snapshot = json(await getAuctionSnapshot(a.roomId, a.bidderA.userId));
      const teamA = snapshot.teams.find((t: any) => t.teamId === a.bidderA.teamId);
      expect(teamA.purchasedPlayers).toHaveLength(1);
      expect(teamA.purchasedPlayers[0].name).toBeTruthy();
      expect(teamA.lastPurchasedPlayer.name).toBeTruthy();
      expect(findKeys(snapshot, [...HIDDEN_PLAYER_KEYS, 'category'])).toEqual([]);

      const rest = await call(getAuctionStateRoute, `/api/rooms/${c}/auction/state`, { code: c }, a.bidderB.token);
      expect(rest.status).toBe(200);
      expect(findKeys(rest.body, [...HIDDEN_PLAYER_KEYS, 'category'])).toEqual([]);
      stopLotTimer(a.roomId);
    });

    it('auction:state socket broadcast after a bid has no hidden ratings', async () => {
      const a = await fx.setupArena();
      await fx.bidOpening(a, 'A');
      await finalizeCurrentLot(a.roomId);
      await advanceAuction(a.roomId); // team A now owns a player; lot 2 is live
      const lot2 = await fx.currentLot(a.roomId);

      const client = ClientSocket(`http://localhost:${port}`, {
        path: '/api/socket',
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        auth: { token: a.bidderB.token },
      });
      sockets.push(client);
      await new Promise<void>((resolve, reject) => {
        client.on('connect', () => resolve());
        client.on('connect_error', reject);
      });
      const joined = new Promise((resolve) => client.once('auction:state', resolve));
      client.emit('auction:join', { roomId: a.roomId });
      await joined;

      const broadcast = new Promise<any>((resolve) => client.once('auction:state', resolve));
      client.emit('auction:place-bid', { roomId: a.roomId, lotId: lot2.id, teamId: a.bidderB.teamId, amount: lot2.basePrice });
      const state = await broadcast;
      expect(state.teams.find((t: any) => t.teamId === a.bidderA.teamId).purchasedPlayers).toHaveLength(1);
      expect(findKeys(state, [...HIDDEN_PLAYER_KEYS, 'category'])).toEqual([]);
      stopLotTimer(a.roomId);
    });
  });

  // ---------------------------------------------------------------------------
  describe('5. trades', () => {
    it('executed-trade response, stored summary and trade history contain no ratings', async () => {
      const t = await fx.setupArena();
      const tc = (await prisma.room.findUniqueOrThrow({ where: { id: t.roomId } })).code;
      (await prisma.roomAuctionPlayer.findMany({ where: { roomId: t.roomId }, select: { playerId: true } })).forEach((p) =>
        usedPlayerIds.add(p.playerId)
      );
      const [pa] = await pickPlayers(PlayerPosition.CF, 1);
      const [pb] = await pickPlayers(PlayerPosition.CB, 1);
      await prisma.squad.create({ data: { teamId: t.bidderA.teamId, playerId: pa.id, purchasePrice: 2, acquiredVia: 'AUCTION' } });
      await prisma.squad.create({ data: { teamId: t.bidderB.teamId, playerId: pb.id, purchasePrice: 2, acquiredVia: 'AUCTION' } });
      await prisma.tradingWindow.create({ data: { roomId: t.roomId, status: TradingWindowStatus.OPEN } });

      const offer = await prisma.tradeOffer.create({
        data: {
          roomId: t.roomId,
          senderTeamId: t.bidderA.teamId,
          receiverTeamId: t.bidderB.teamId,
          proposingTeamId: t.bidderA.teamId,
          senderAccepted: true,
        },
      });
      const version = await prisma.tradeOfferVersion.create({
        data: { tradeOfferId: offer.id, versionNumber: 1, proposingTeamId: t.bidderA.teamId, senderAccepted: true },
      });
      await prisma.tradeOfferPlayer.createMany({
        data: [
          { tradeOfferId: offer.id, versionId: version.id, playerId: pa.id, fromTeamId: t.bidderA.teamId, toTeamId: t.bidderB.teamId },
          { tradeOfferId: offer.id, versionId: version.id, playerId: pb.id, fromTeamId: t.bidderB.teamId, toTeamId: t.bidderA.teamId },
        ],
      });

      // Receiver accepts -> executes (this is exactly what the trade:accept socket handler emits as trade:executed)
      const result = await acceptTradeOffer(t.bidderB.userId, offer.id, 1);
      expect(result.executed).toBe(true);
      expect(result.transaction!.transfers).toHaveLength(2);
      expect(findKeys(json(result.transaction), HIDDEN_PLAYER_KEYS)).toEqual([]);

      const stored = await prisma.tradeTransaction.findFirstOrThrow({ where: { tradeOfferId: offer.id } });
      expect(findKeys(stored.summary, HIDDEN_PLAYER_KEYS)).toEqual([]);
      expect((stored.summary as any).transferredPlayers).toHaveLength(2);

      const history = await getRoomTradeHistory(t.roomId);
      expect(history[0].transfers[0].playerName).toBeTruthy();
      expect(findKeys(json(history), HIDDEN_PLAYER_KEYS)).toEqual([]);

      const rest = await call(getTradeHistoryRoute, `/api/rooms/${tc}/trading/history`, { code: tc }, t.bidderA.token);
      expect(rest.status).toBe(200);
      expect(findKeys(rest.body, HIDDEN_PLAYER_KEYS)).toEqual([]);

      // Ownership actually moved (behaviour unchanged)
      expect(await prisma.squad.count({ where: { teamId: t.bidderB.teamId, playerId: pa.id } })).toBe(1);
      expect(await prisma.squad.count({ where: { teamId: t.bidderA.teamId, playerId: pb.id } })).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  describe('6. database ratings are preserved', () => {
    it('player ratings and attributes remain in the database', async () => {
      const p = await prisma.player.findFirstOrThrow({ where: { id: { startsWith: 'player_' } } });
      expect(p.overallRating).toBeGreaterThan(0);
      expect(p.finishing).toBeGreaterThan(0);
      expect(p[`rating${p.primaryPosition}` as 'ratingGK']).toBe(p.overallRating);
      expect(p.performanceCategory).toBeTruthy();
    });
  });
});
