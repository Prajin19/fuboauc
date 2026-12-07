import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import {
  generateRoomAuctionPool,
  excludePlayerFromPool,
  lockRoomAuctionPool,
  PoolStateError,
  POOL_IS_AUTOMATIC,
} from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  pauseAuction,
  endAuction,
  finalizeCurrentLot,
  advanceAuction,
} from '../src/modules/auction/auction-state.service';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { RoomStatus, RoomVisibility } from '@prisma/client';
import { createAuctionFixture, Arena } from './setup/auction-fixture';
import { GET as getPool, POST as postPool, PATCH as patchPool } from '../src/app/api/rooms/[code]/pool/route';
import { DELETE as excludeRoute } from '../src/app/api/rooms/[code]/pool/exclude/[playerId]/route';

/**
 * Player-pool safety: nobody previews or changes the pool by hand (every pool route is
 * refused); the server draws it, under a room lock, when the auction starts, and it can
 * only change before the auction is initialized. Test DB only.
 */
const fx = createAuctionFixture('pr');
const extraUserIds: string[] = [];

function request(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.cookie = `arena_token=${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function call(
  handler: (req: NextRequest, ctx: any) => Promise<NextResponse>,
  method: 'GET' | 'POST' | 'PATCH',
  code: string,
  token?: string,
  body?: unknown
) {
  const res = await handler(request(method, `/api/rooms/${code}/pool`, token, body), { params: { code } });
  return { status: res.status, body: await res.json() };
}

async function codeOf(roomId: string) {
  return (await prisma.room.findUniqueOrThrow({ where: { id: roomId } })).code;
}

/** Comparable snapshot of everything a pool change could affect. */
async function poolState(roomId: string) {
  const [pool, settings, lots, purchases, auction] = await Promise.all([
    prisma.roomAuctionPlayer.findMany({
      where: { roomId },
      orderBy: { playerId: 'asc' },
      select: { playerId: true, status: true, selectionOrder: true, assignedRound: true, basePriceSnapshot: true },
    }),
    prisma.roomSettings.findUniqueOrThrow({ where: { roomId }, select: { isPoolLocked: true, randomSeed: true } }),
    prisma.auctionLot.findMany({ where: { roomId }, orderBy: { id: 'asc' }, select: { id: true, playerId: true, status: true } }),
    prisma.playerPurchase.count({ where: { roomId } }),
    prisma.auction.findUnique({ where: { roomId }, select: { status: true, version: true } }),
  ]);
  return json({ pool, settings, lots, purchases, auction });
}
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

/** A room with two teams and a generated (unlocked) pool, in the requested pre-auction status. No auction record. */
async function preAuctionRoom(status: RoomStatus) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
  const admin = await registerUser({ email: `pr_ad_${stamp}@pool.test`, username: `prad${stamp}`.slice(0, 20), password: 'Password123!' });
  const a = await registerUser({ email: `pr_a_${stamp}@pool.test`, username: `pra${stamp}`.slice(0, 20), password: 'Password123!' });
  const b = await registerUser({ email: `pr_b_${stamp}@pool.test`, username: `prb${stamp}`.slice(0, 20), password: 'Password123!' });
  extraUserIds.push(admin.user.id, a.user.id, b.user.id);
  const room = await createRoom(admin.user.id, { name: `Pool Room ${stamp}`, visibility: RoomVisibility.PRIVATE } as any);
  fx.roomIds.push(room.id);
  await joinRoomByCode(a.user.id, room.code);
  await joinRoomByCode(b.user.id, room.code);
  await createTeam(a.user.id, room.id, { name: `PA ${stamp}` });
  await createTeam(b.user.id, room.id, { name: `PB ${stamp}` });
  if (status !== RoomStatus.WAITING) await updateRoomStatus(admin.user.id, room.id, RoomStatus.REGISTRATION_CLOSED);
  if (status === RoomStatus.AUCTION_READY) await updateRoomStatus(admin.user.id, room.id, RoomStatus.AUCTION_READY);
  return { roomId: room.id, code: room.code, adminId: admin.user.id, adminToken: admin.token, memberToken: a.token };
}

describe('Player-pool regeneration safety', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });

  afterAll(async () => {
    for (const r of fx.roomIds) stopLotTimer(r);
    await fx.cleanup();
    await prisma.session.deleteMany({ where: { userId: { in: extraUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
  });

  // ---------------------------------------------------------------------------
  describe('1. regeneration is refused once an auction exists', () => {
    const scenarios: Array<[string, (a: Arena) => Promise<void>]> = [
      ['active lot', async () => {}],
      ['paused auction', async (a) => {
        await pauseAuction(a.roomId, a.adminId);
      }],
      ['completed auction (TRADING)', async (a) => {
        await fx.bidOpening(a, 'A');
        await finalizeCurrentLot(a.roomId);
        await advanceAuction(a.roomId);
        await endAuction(a.roomId, a.adminId);
      }],
    ];

    it.each(scenarios)('%s: POST is refused and nothing changes', async (_name, prepare) => {
      const arena = await fx.setupArena();
      await prepare(arena);
      const code = await codeOf(arena.roomId);
      const before = await poolState(arena.roomId);
      expect(before.settings.isPoolLocked).toBe(true); // initialization locked the pool

      const res = await call(postPool, 'POST', code, arena.adminToken, { seed: 'attack' });
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBe(POOL_IS_AUTOMATIC);

      // Even an internal forced call cannot bypass the status gate.
      await expect(generateRoomAuctionPool(arena.roomId, { seed: 'forced' }, true)).rejects.toBeInstanceOf(PoolStateError);

      expect(await poolState(arena.roomId)).toEqual(before);
    });

    it('TRADING room status alone also blocks regeneration', async () => {
      const arena = await fx.setupArena();
      await endAuction(arena.roomId, arena.adminId);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.TRADING);
      // Simulate a cleared lock flag: the status/auction gate must still refuse.
      await prisma.roomSettings.update({ where: { roomId: arena.roomId }, data: { isPoolLocked: false } });
      const before = await poolState(arena.roomId);
      await expect(generateRoomAuctionPool(arena.roomId)).rejects.toThrow(/cannot change after the auction has been initialized/);
      expect(await poolState(arena.roomId)).toEqual(before);
    });
  });

  // ---------------------------------------------------------------------------
  it('2. members and the admin cannot regenerate (403) and logged-out callers get 401; nothing changes', async () => {
    const room = await preAuctionRoom(RoomStatus.WAITING);
    await generateRoomAuctionPool(room.roomId, { seed: 'initial' });
    const before = await poolState(room.roomId);

    expect((await call(postPool, 'POST', room.code, room.adminToken)).status).toBe(403);
    expect((await call(postPool, 'POST', room.code, room.memberToken)).status).toBe(403);
    expect((await call(postPool, 'POST', room.code)).status).toBe(401);
    expect(await poolState(room.roomId)).toEqual(before);
  });

  it('3. a re-draw respects the pool lock before the auction starts', async () => {
    const room = await preAuctionRoom(RoomStatus.AUCTION_READY);
    await generateRoomAuctionPool(room.roomId, { seed: 'initial' });
    await lockRoomAuctionPool(room.adminId, room.roomId);
    const before = await poolState(room.roomId);

    await expect(generateRoomAuctionPool(room.roomId, { seed: 'reroll' })).rejects.toThrow(/locked/i);
    expect(await poolState(room.roomId)).toEqual(before);
  });

  it.each([RoomStatus.WAITING, RoomStatus.REGISTRATION_CLOSED, RoomStatus.AUCTION_READY])(
    '4. every pool route (preview, re-roll, lock, exclude) is refused in %s and writes nothing',
    async (status) => {
      const room = await preAuctionRoom(status);
      await generateRoomAuctionPool(room.roomId, { seed: 'first-draw' });
      const target = await prisma.roomAuctionPlayer.findFirstOrThrow({ where: { roomId: room.roomId } });
      const before = await poolState(room.roomId);

      for (const token of [room.adminToken, room.memberToken]) {
        for (const [handler, method] of [[getPool, 'GET'], [postPool, 'POST'], [patchPool, 'PATCH']] as const) {
          const res = await call(handler, method, room.code, token, method === 'GET' ? undefined : { seed: 'second-draw' });
          expect(res.status).toBe(403);
          expect(res.body.error).toBe(POOL_IS_AUTOMATIC);
        }
        const excluded = await excludeRoute(
          request('DELETE', `/api/rooms/${room.code}/pool/exclude/${target.playerId}`, token)
        );
        expect(excluded.status).toBe(403);
        expect((await excluded.json()).error).toBe(POOL_IS_AUTOMATIC);
      }
      expect((await call(getPool, 'GET', room.code)).status).toBe(401);
      expect(await poolState(room.roomId)).toEqual(before);
    }
  );

  it.each([
    ['huge totalRounds', { totalRounds: 1_000_000 }],
    ['negative playersPerRound', { playersPerRound: -1 }],
    ['fractional totalRounds', { totalRounds: 2.5 }],
    ['unknown key', { totalRounds: 3, dropTables: true }],
    ['overlong seed', { seed: 'x'.repeat(65) }],
    ['unknown composition key', { roundComposition: { keepers: 3 } }],
    ['out-of-range weight', { categoryWeights: { LEGEND: 1000 } }],
    ['non-object body', [1, 2, 3]],
  ])('5. refuses any body (%s) with 403 and writes nothing', async (_name, body) => {
    const room = await preAuctionRoom(RoomStatus.WAITING);
    await generateRoomAuctionPool(room.roomId, { seed: 'stable' });
    const before = await poolState(room.roomId);

    const res = await call(postPool, 'POST', room.code, room.adminToken, body);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe(POOL_IS_AUTOMATIC);
    expect(await poolState(room.roomId)).toEqual(before);
  });

  // ---------------------------------------------------------------------------
  it('6. concurrent first draws and re-draws leave exactly one consistent pool', async () => {
    const room = await preAuctionRoom(RoomStatus.WAITING);
    expect(await prisma.roomAuctionPlayer.count({ where: { roomId: room.roomId } })).toBe(0);

    await Promise.all([
      generateRoomAuctionPool(room.roomId, {}, false, { onlyIfEmpty: true }),
      generateRoomAuctionPool(room.roomId, {}, false, { onlyIfEmpty: true }),
      generateRoomAuctionPool(room.roomId, {}, false, { onlyIfEmpty: true }),
      generateRoomAuctionPool(room.roomId, {}, false, { onlyIfEmpty: true }),
      generateRoomAuctionPool(room.roomId, { totalRounds: 4, playersPerRound: 5 }),
      generateRoomAuctionPool(room.roomId, { totalRounds: 4, playersPerRound: 5 }),
    ]);

    const rows = await prisma.roomAuctionPlayer.findMany({ where: { roomId: room.roomId }, orderBy: { selectionOrder: 'asc' } });
    const orders = rows.map((r) => r.selectionOrder);
    // One draw: contiguous, unique selection orders (a merged double draw would repeat them)
    expect(new Set(orders).size).toBe(rows.length);
    expect(orders).toEqual(Array.from({ length: rows.length }, (_, i) => i + 1));
    expect(new Set(rows.map((r) => r.playerId)).size).toBe(rows.length);
    // Every row belongs to the same draw (one seed recorded, consistent per-round sizes)
    const perRound = new Map<number, number>();
    rows.forEach((r) => perRound.set(r.assignedRound, (perRound.get(r.assignedRound) ?? 0) + 1));
    const sizes = Array.from(perRound.values());
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });

  it('7. a re-draw racing initialization can never leave lots and pool out of sync', async () => {
    const room = await preAuctionRoom(RoomStatus.AUCTION_READY);
    await generateRoomAuctionPool(room.roomId, { seed: 'before-init', totalRounds: 3, playersPerRound: 5 });

    const [reroll, init] = await Promise.allSettled([
      generateRoomAuctionPool(room.roomId, { seed: 'racing-reroll', totalRounds: 3, playersPerRound: 5 }),
      initializeAuctionForRoom(room.roomId, room.adminId),
    ]);
    expect(init.status).toBe('fulfilled');
    // Either the re-draw ran first, or initialization locked the pool and refused it.
    if (reroll.status === 'rejected') expect(reroll.reason).toBeInstanceOf(PoolStateError);

    const poolIds = (await prisma.roomAuctionPlayer.findMany({ where: { roomId: room.roomId }, select: { playerId: true } }))
      .map((p) => p.playerId)
      .sort();
    const lotIds = (await prisma.auctionLot.findMany({ where: { roomId: room.roomId }, select: { playerId: true } }))
      .map((l) => l.playerId)
      .sort();
    expect(lotIds).toEqual(poolIds);
    expect((await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: room.roomId } })).isPoolLocked).toBe(true);

    // And after initialization any further re-draw is refused
    await expect(generateRoomAuctionPool(room.roomId, { seed: 'late' })).rejects.toBeInstanceOf(PoolStateError);
  });

  // ---------------------------------------------------------------------------
  describe('8. GET is refused and never writes', () => {
    it('empty pool + locked flag: refused without writing', async () => {
      const room = await preAuctionRoom(RoomStatus.WAITING);
      await prisma.roomSettings.update({ where: { roomId: room.roomId }, data: { isPoolLocked: true } });

      const res = await call(getPool, 'GET', room.code, room.memberToken);
      expect(res.status).toBe(403);
      expect(res.body.pool).toBeUndefined();
      expect(await prisma.roomAuctionPlayer.count({ where: { roomId: room.roomId } })).toBe(0);
    });

    it('empty pool after initialization (lock flag cleared): refused, no write', async () => {
      const arena = await fx.setupArena();
      const code = await codeOf(arena.roomId);
      await prisma.roomAuctionPlayer.deleteMany({ where: { roomId: arena.roomId } });
      await prisma.roomSettings.update({ where: { roomId: arena.roomId }, data: { isPoolLocked: false } });

      const res = await call(getPool, 'GET', code, arena.bidderA.token);
      expect(res.status).toBe(403);
      expect(await prisma.roomAuctionPlayer.count({ where: { roomId: arena.roomId } })).toBe(0);
    });

    it('a fresh room: GET draws nothing; the auction start draws and locks the pool', async () => {
      const room = await preAuctionRoom(RoomStatus.AUCTION_READY);
      const res = await call(getPool, 'GET', room.code, room.memberToken);
      expect(res.status).toBe(403);
      expect(await prisma.roomAuctionPlayer.count({ where: { roomId: room.roomId } })).toBe(0);

      const started = await startAuction(room.roomId, room.adminId);
      expect(started.alreadyStarted).toBe(false);
      const drawn = await prisma.roomAuctionPlayer.count({ where: { roomId: room.roomId } });
      expect(drawn).toBeGreaterThan(0);
      expect(await prisma.auctionLot.count({ where: { roomId: room.roomId } })).toBe(drawn);
      expect((await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: room.roomId } })).isPoolLocked).toBe(true);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: room.roomId } })).status).toBe(RoomStatus.AUCTION_ACTIVE);
    });
  });

  // ---------------------------------------------------------------------------
  it('9. exclusions are refused after initialization even if the lock flag is cleared', async () => {
    const arena = await fx.setupArena();
    await prisma.roomSettings.update({ where: { roomId: arena.roomId }, data: { isPoolLocked: false } });
    const target = await prisma.roomAuctionPlayer.findFirstOrThrow({ where: { roomId: arena.roomId } });
    const before = await poolState(arena.roomId);

    await expect(excludePlayerFromPool(arena.adminId, arena.roomId, target.playerId)).rejects.toBeInstanceOf(PoolStateError);
    expect(await poolState(arena.roomId)).toEqual(before);
  });

  it('9b. pre-auction exclusion still works for the admin', async () => {
    const room = await preAuctionRoom(RoomStatus.WAITING);
    await generateRoomAuctionPool(room.roomId, { seed: 'exclude' });
    const target = await prisma.roomAuctionPlayer.findFirstOrThrow({ where: { roomId: room.roomId } });
    await excludePlayerFromPool(room.adminId, room.roomId, target.playerId);
    expect(await prisma.roomAuctionPlayer.count({ where: { roomId: room.roomId, playerId: target.playerId } })).toBe(0);
  });

  it('10. initialization still locks the pool and creates lots from it', async () => {
    const room = await preAuctionRoom(RoomStatus.AUCTION_READY);
    await generateRoomAuctionPool(room.roomId, { seed: 'init', totalRounds: 2, playersPerRound: 4 });
    expect((await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: room.roomId } })).isPoolLocked).toBe(false);

    await initializeAuctionForRoom(room.roomId, room.adminId);
    expect((await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: room.roomId } })).isPoolLocked).toBe(true);
    expect(await prisma.auctionLot.count({ where: { roomId: room.roomId } })).toBe(
      await prisma.roomAuctionPlayer.count({ where: { roomId: room.roomId } })
    );
  });
});
