import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom } from '../src/modules/rooms/service';
import { RoomVisibility, LotStatus } from '@prisma/client';
import { getLotCloseFailure, stopLotTimer } from '../src/server/socket/auction-timer';
import { createAuctionFixture, Arena } from './setup/auction-fixture';

import { GET as getAuctionState } from '../src/app/api/rooms/[code]/auction/state/route';
import { GET as getAuctionEvents } from '../src/app/api/rooms/[code]/auction/events/route';
import { GET as getRoom } from '../src/app/api/rooms/[code]/route';
import { GET as getPool } from '../src/app/api/rooms/[code]/pool/route';
import { GET as getSquad } from '../src/app/api/rooms/[code]/teams/[teamId]/squad/route';
import { GET as getLineup } from '../src/app/api/rooms/[code]/teams/[teamId]/lineup/route';
import { GET as getTournament } from '../src/app/api/rooms/[code]/tournament/route';
import { GET as getReadiness } from '../src/app/api/rooms/[code]/tournament/readiness/route';
import { GET as getMatch } from '../src/app/api/rooms/[code]/tournament/matches/[id]/route';
import { GET as getTradeHistory } from '../src/app/api/rooms/[code]/trading/history/route';
import { GET as getTradingWindow } from '../src/app/api/rooms/[code]/trading/window/route';
import { GET as getChat } from '../src/app/api/rooms/[code]/chat/route';
import { GET as getOffers } from '../src/app/api/rooms/[code]/trading/offers/route';
import { GET as getPublicRoomList } from '../src/app/api/rooms/route';

/**
 * REST private-room authorization: 401 logged out, 403 non-member, 404 cross-room ids,
 * minimal preview for non-members, and no state changes from unauthorized reads.
 * Test DB only.
 */
const fx = createAuctionFixture('ra');

function request(path: string, token?: string) {
  return new NextRequest(`http://localhost${path}`, {
    method: 'GET',
    headers: token ? { cookie: `arena_token=${token}` } : {},
  });
}

async function call(handler: (req: NextRequest, ctx: any) => Promise<NextResponse>, path: string, params: any, token?: string) {
  const res = await handler(request(path, token), { params });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

let arena: Arena;
let code: string;
let outsiderToken: string;
let outsiderId: string;
let matchId: string;
let otherArena: Arena;
let otherCode: string;
let otherMatchId: string;

async function createMatchFor(a: Arena) {
  const tournament = await prisma.tournament.create({ data: { roomId: a.roomId } });
  const match = await prisma.match.create({
    data: {
      tournamentId: tournament.id,
      roundNumber: 1,
      matchOrder: 1,
      homeTeamId: a.bidderA.teamId,
      awayTeamId: a.bidderB.teamId,
    },
  });
  return match.id;
}

type Route = {
  name: string;
  handler: (req: NextRequest, ctx: any) => Promise<NextResponse>;
  path: () => string;
  params: () => any;
  /** Member is expected to get exactly 200 (tournament snapshot may legitimately be 400 without a tournament). */
  member200: boolean;
};

const routes: Route[] = [
  { name: 'auction/state', handler: getAuctionState, path: () => `/api/rooms/${code}/auction/state`, params: () => ({ code }), member200: true },
  { name: 'auction/events', handler: getAuctionEvents, path: () => `/api/rooms/${code}/auction/events`, params: () => ({ code }), member200: true },
  {
    name: 'teams/[teamId]/squad',
    handler: getSquad,
    path: () => `/api/rooms/${code}/teams/${arena.bidderA.teamId}/squad`,
    params: () => ({ code, teamId: arena.bidderA.teamId }),
    member200: true,
  },
  {
    name: 'teams/[teamId]/lineup',
    handler: getLineup,
    path: () => `/api/rooms/${code}/teams/${arena.bidderA.teamId}/lineup`,
    params: () => ({ code, teamId: arena.bidderA.teamId }),
    member200: true,
  },
  { name: 'tournament', handler: getTournament, path: () => `/api/rooms/${code}/tournament`, params: () => ({ code }), member200: false },
  { name: 'tournament/readiness', handler: getReadiness, path: () => `/api/rooms/${code}/tournament/readiness`, params: () => ({ code }), member200: true },
  {
    name: 'tournament/matches/[id]',
    handler: getMatch,
    path: () => `/api/rooms/${code}/tournament/matches/${matchId}`,
    params: () => ({ code, id: matchId }),
    member200: true,
  },
  { name: 'trading/history', handler: getTradeHistory, path: () => `/api/rooms/${code}/trading/history`, params: () => ({ code }), member200: true },
  { name: 'trading/window', handler: getTradingWindow, path: () => `/api/rooms/${code}/trading/window`, params: () => ({ code }), member200: true },
];

describe('REST private-room authorization', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');

    arena = await fx.setupArena();
    code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    matchId = await createMatchFor(arena);

    otherArena = await fx.setupArena();
    otherCode = (await prisma.room.findUniqueOrThrow({ where: { id: otherArena.roomId } })).code;
    otherMatchId = await createMatchFor(otherArena);

    const outsider = await registerUser({
      email: `ra_out_${Date.now()}@authz.test`,
      username: `raout${Date.now()}`.slice(0, 20),
      password: 'Password123!',
    });
    outsiderToken = outsider.token;
    outsiderId = outsider.user.id;
  }, 120_000); // builds two full auction rooms + matches; Vitest's 10 s hook default is too tight under full-suite load

  afterAll(async () => {
    for (const r of fx.roomIds) stopLotTimer(r);
    await fx.cleanup();
    // outsiderId stays unset if setup failed first; an undefined id would delete every user.
    if (outsiderId) {
      await prisma.session.deleteMany({ where: { userId: outsiderId } });
      await prisma.user.deleteMany({ where: { id: outsiderId } });
    }
  });

  // ---------------------------------------------------------------------------
  describe('1. every private room GET: 401 logged out, 403 non-member, allowed for members', () => {
    it.each(routes.map((r) => [r.name, r] as const))('%s', async (_name, r) => {
      const anon = await call(r.handler, r.path(), r.params());
      expect(anon.status).toBe(401);
      expect(anon.body?.success).toBe(false);

      const outsider = await call(r.handler, r.path(), r.params(), outsiderToken);
      expect(outsider.status).toBe(403);
      expect(outsider.body?.success).toBe(false);

      const member = await call(r.handler, r.path(), r.params(), arena.bidderA.token);
      expect([401, 403, 404]).not.toContain(member.status);
      if (r.member200) expect(member.status).toBe(200);

      const admin = await call(r.handler, r.path(), r.params(), arena.adminToken);
      expect([401, 403, 404]).not.toContain(admin.status);
    });

    it('room details: 401 logged out; members get full details', async () => {
      const anon = await call(getRoom, `/api/rooms/${code}`, { code });
      expect(anon.status).toBe(401);

      const member = await call(getRoom, `/api/rooms/${code}`, { code }, arena.bidderA.token);
      expect(member.status).toBe(200);
      expect(member.body.room.isPreview).toBeUndefined();
      expect(member.body.room.members.length).toBeGreaterThanOrEqual(3);
      expect(member.body.room.teams.length).toBe(2);
      expect(member.body.room.settings).not.toBeNull();
      expect(member.body.room.currentUserMembership).not.toBeNull();
    });

    it('unknown room returns 404 for authenticated users and 401 for logged-out users', async () => {
      expect((await call(getAuctionState, '/api/rooms/ZZZZZZ/auction/state', { code: 'ZZZZZZ' })).status).toBe(401);
      expect((await call(getAuctionState, '/api/rooms/ZZZZZZ/auction/state', { code: 'ZZZZZZ' }, outsiderToken)).status).toBe(404);
    });
  });

  // ---------------------------------------------------------------------------
  describe('2–3. auction state recovery runs only for verified members', () => {
    it('2. logged-out and non-member state reads on an expired lot change nothing', async () => {
      const a = await fx.setupArena();
      const c = (await prisma.room.findUniqueOrThrow({ where: { id: a.roomId } })).code;
      const { lot } = await fx.bidOpening(a, 'A');
      await fx.expireCurrentLot(a.roomId);
      const before = {
        lot: await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } }),
        auction: await prisma.auction.findUniqueOrThrow({ where: { roomId: a.roomId } }),
        events: await prisma.auctionEvent.count({ where: { roomId: a.roomId } }),
      };

      for (let i = 0; i < 3; i++) {
        expect((await call(getAuctionState, `/api/rooms/${c}/auction/state`, { code: c })).status).toBe(401);
        expect((await call(getAuctionState, `/api/rooms/${c}/auction/state`, { code: c }, outsiderToken)).status).toBe(403);
      }

      expect(await prisma.playerPurchase.count({ where: { roomId: a.roomId } })).toBe(0);
      expect(await prisma.auctionEvent.count({ where: { roomId: a.roomId } })).toBe(before.events);
      const lotAfter = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
      expect(lotAfter.status).toBe(LotStatus.IN_AUCTION);
      expect(lotAfter.version).toBe(before.lot.version);
      const auctionAfter = await prisma.auction.findUniqueOrThrow({ where: { roomId: a.roomId } });
      expect(auctionAfter.status).toBe(before.auction.status);
      expect(auctionAfter.version).toBe(before.auction.version);
    });

    it('3a. a member read recovers an expired lot exactly once', async () => {
      const a = await fx.setupArena();
      const c = (await prisma.room.findUniqueOrThrow({ where: { id: a.roomId } })).code;
      const { lot, teamId } = await fx.bidOpening(a, 'A');
      await fx.expireCurrentLot(a.roomId);

      const first = await call(getAuctionState, `/api/rooms/${c}/auction/state`, { code: c }, a.bidderB.token);
      expect(first.status).toBe(200);
      expect(first.body.currentUserId).toBe(a.bidderB.userId);
      expect(first.body.isCurrentUserAdmin).toBe(false);

      const second = await call(getAuctionState, `/api/rooms/${c}/auction/state`, { code: c }, a.adminToken);
      expect(second.status).toBe(200);
      expect(second.body.isCurrentUserAdmin).toBe(true);

      const sold = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
      expect(sold.status).toBe(LotStatus.SOLD);
      expect(sold.soldToTeamId).toBe(teamId);
      expect(await prisma.playerPurchase.count({ where: { roomId: a.roomId, playerId: lot.playerId } })).toBe(1);
      expect(await prisma.auctionEvent.count({ where: { roomId: a.roomId, type: 'PLAYER_SOLD' } })).toBe(1);
      expect(await prisma.teamPurseTransaction.count({ where: { roomId: a.roomId, referenceId: lot.id } })).toBe(1);
    });

    it('3b. M2 cooldown still applies to member polling after a failed close', async () => {
      const a = await fx.setupArena();
      const c = (await prisma.room.findUniqueOrThrow({ where: { id: a.roomId } })).code;
      const { lot, price, teamId } = await fx.bidOpening(a, 'A');
      await fx.expireCurrentLot(a.roomId);
      await prisma.team.update({ where: { id: teamId }, data: { purse: price / 4 } });

      const first = await call(getAuctionState, `/api/rooms/${c}/auction/state`, { code: c }, a.adminToken);
      expect(first.status).toBe(200);
      expect(getLotCloseFailure(a.roomId)).toMatchObject({ lotId: lot.id, cycles: 1 });

      for (let i = 0; i < 4; i++) {
        expect((await call(getAuctionState, `/api/rooms/${c}/auction/state`, { code: c }, a.bidderB.token)).status).toBe(200);
      }
      expect(getLotCloseFailure(a.roomId)?.cycles).toBe(1); // still inside the cooldown: no new attempt
      expect(await prisma.playerPurchase.count({ where: { roomId: a.roomId } })).toBe(0);
      expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);
    });
  });

  // ---------------------------------------------------------------------------
  describe('4. cross-room ids are rejected with 404', () => {
    it('squad and lineup reject a teamId from another room', async () => {
      const foreignTeam = otherArena.bidderA.teamId;
      const squad = await call(getSquad, `/api/rooms/${code}/teams/${foreignTeam}/squad`, { code, teamId: foreignTeam }, arena.adminToken);
      expect(squad.status).toBe(404);
      const lineup = await call(getLineup, `/api/rooms/${code}/teams/${foreignTeam}/lineup`, { code, teamId: foreignTeam }, arena.adminToken);
      expect(lineup.status).toBe(404);
      expect(await prisma.finalLineup.count({ where: { teamId: foreignTeam } })).toBe(0);

      // The same team is reachable through its own room
      const own = await call(getSquad, `/api/rooms/${otherCode}/teams/${foreignTeam}/squad`, { code: otherCode, teamId: foreignTeam }, otherArena.adminToken);
      expect(own.status).toBe(200);
    });

    it('match details reject a match from another room’s tournament', async () => {
      const foreign = await call(getMatch, `/api/rooms/${code}/tournament/matches/${otherMatchId}`, { code, id: otherMatchId }, arena.adminToken);
      expect(foreign.status).toBe(404);
      const own = await call(getMatch, `/api/rooms/${code}/tournament/matches/${matchId}`, { code, id: matchId }, arena.adminToken);
      expect(own.status).toBe(200);
      expect(own.body.match.id).toBe(matchId);
      const missing = await call(getMatch, `/api/rooms/${code}/tournament/matches/nope`, { code, id: 'nope' }, arena.adminToken);
      expect(missing.status).toBe(404);
    });
  });

  // ---------------------------------------------------------------------------
  describe('5. invitation preview', () => {
    it('an authenticated non-member receives only the minimal preview', async () => {
      const res = await call(getRoom, `/api/rooms/${code}`, { code }, outsiderToken);
      expect(res.status).toBe(200);
      const room = res.body.room;
      expect(room.isPreview).toBe(true);
      expect(Object.keys(room).sort()).toEqual(
        [
          'code',
          'currentUserMembership',
          'id',
          'isCurrentUserAdmin',
          'isPreview',
          'maxTeams',
          'memberCount',
          'members',
          'name',
          'settings',
          'status',
          'teamCount',
          'teams',
          'visibility',
        ].sort()
      );
      expect(room.members).toEqual([]);
      expect(room.teams).toEqual([]);
      expect(room.settings).toBeNull();
      expect(room.currentUserMembership).toBeNull();
      expect(room.isCurrentUserAdmin).toBe(false);
      expect(room.teamCount).toBe(2);
      expect(room.memberCount).toBeGreaterThanOrEqual(3);
      const raw = JSON.stringify(res.body);
      expect(raw).not.toMatch(/purse|adminId|randomSeed|captain|username/i);
    });
  });

  // ---------------------------------------------------------------------------
  describe('6. unauthorized reads cannot trigger create-on-read writes', () => {
    it('pool, lineup and trading window are not created by logged-out or non-member reads', async () => {
      const fresh = await createRoom(arena.adminId, { name: 'RA Bare Room', visibility: RoomVisibility.PRIVATE } as any);
      fx.roomIds.push(fresh.id);
      const freshCode = fresh.code;

      for (const token of [undefined, outsiderToken]) {
        expect((await call(getPool, `/api/rooms/${freshCode}/pool`, { code: freshCode }, token)).status).toBe(token ? 403 : 401);
        expect((await call(getTradingWindow, `/api/rooms/${freshCode}/trading/window`, { code: freshCode }, token)).status).toBe(token ? 403 : 401);
        expect(
          (await call(getLineup, `/api/rooms/${code}/teams/${arena.bidderB.teamId}/lineup`, { code, teamId: arena.bidderB.teamId }, token)).status
        ).toBe(token ? 403 : 401);
      }

      expect(await prisma.roomAuctionPlayer.count({ where: { roomId: fresh.id } })).toBe(0);
      expect(await prisma.tradingWindow.count({ where: { roomId: fresh.id } })).toBe(0);
      expect(await prisma.finalLineup.count({ where: { teamId: arena.bidderB.teamId } })).toBe(0);

      // Sanity: the same reads by a member still behave as before (create-on-read for members).
      expect((await call(getTradingWindow, `/api/rooms/${freshCode}/trading/window`, { code: freshCode }, arena.adminToken)).status).toBe(200);
      expect(await prisma.tradingWindow.count({ where: { roomId: fresh.id } })).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  describe('7. existing authorized routes are unchanged', () => {
    it('chat: 401 logged out, 403 non-member, 200 member', async () => {
      expect((await call(getChat, `/api/rooms/${code}/chat`, { code })).status).toBe(401);
      expect((await call(getChat, `/api/rooms/${code}/chat`, { code }, outsiderToken)).status).toBe(403);
      const member = await call(getChat, `/api/rooms/${code}/chat`, { code }, arena.bidderA.token);
      expect(member.status).toBe(200);
      expect(member.body.success).toBe(true);
    });

    it('trading offers: 401 logged out, 200 member', async () => {
      expect((await call(getOffers, `/api/rooms/${code}/trading/offers`, { code })).status).toBe(401);
      const member = await call(getOffers, `/api/rooms/${code}/trading/offers?filter=all`, { code }, arena.bidderA.token);
      expect(member.status).toBe(200);
    });

    it('public room listing still works logged out and never lists private rooms', async () => {
      const publicRoom = await createRoom(arena.adminId, { name: 'RA Public Room', visibility: RoomVisibility.PUBLIC } as any);
      fx.roomIds.push(publicRoom.id);

      const res = await getPublicRoomList(request('/api/rooms?search=RA%20'));
      const body = await res.json();
      expect(res.status).toBe(200);
      const codes = body.rooms.map((r: any) => r.code);
      expect(codes).toContain(publicRoom.code);
      expect(codes).not.toContain(code); // fixture rooms are PRIVATE
    });
  });
});
