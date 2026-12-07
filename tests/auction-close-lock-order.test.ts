import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { finalizeCurrentLot, advanceAuction, endAuction } from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { LotStatus } from '@prisma/client';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * Regression: bid-vs-close Room lock deadlock (Postgres 40P01).
 *
 * placeBid holds the AuctionLot row lock and later inserts an AuctionEvent, whose
 * roomId foreign-key check takes FOR KEY SHARE on the Room row. The closing paths
 * lock Room first and then the lot. With Room FOR UPDATE this formed a cycle; with
 * Room FOR NO KEY UPDATE the FK check is compatible and the bid finishes first.
 * Test DB only.
 */
const fx = createAuctionFixture('lk');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isDeadlock = (e: unknown) => /40P01|deadlock/i.test(String((e as any)?.message ?? e));

describe('Auction close vs bid lock ordering (40P01 regression)', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });
  afterAll(async () => {
    await fx.cleanup();
  });

  /**
   * Exact sequence that deadlocked:
   *   T1 (bid): lock lot FOR UPDATE ... INSERT AuctionEvent (FK -> FOR KEY SHARE on Room)
   *   T2 (close): lock Room, then wait for the lot
   */
  it.each([
    ['finalizeCurrentLot (timer close)', (roomId: string) => finalizeCurrentLot(roomId, { requireExpired: true, source: 'TIMER' })],
    ['advanceAuction (admin Next Lot)', (roomId: string) => advanceAuction(roomId)],
  ])('bid-side FK lock and %s complete without deadlock', async (_label, close) => {
    const arena = await fx.setupArena();
    const { lot } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });

    let t1Error: unknown = null;
    const t1 = prisma
      .$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${lot.id} FOR UPDATE`;
          await sleep(400); // the close transaction locks Room and queues on the lot meanwhile
          // Real FK-checked insert, exactly as placeBid records BID_ACCEPTED
          await tx.auctionEvent.create({
            data: { roomId: arena.roomId, auctionId: auction.id, type: 'BID_REJECTED', details: { probe: true } },
          });
          throw new Error('ROLLBACK_PROBE'); // leave no trace
        },
        { timeout: 15000, maxWait: 5000 }
      )
      .catch((e) => {
        if (!String(e?.message).includes('ROLLBACK_PROBE')) t1Error = e;
      });

    await sleep(100);
    let t2Error: unknown = null;
    const t2 = close(arena.roomId).catch((e) => {
      t2Error = e;
    });

    await Promise.all([t1, t2]);
    expect(isDeadlock(t1Error)).toBe(false);
    expect(isDeadlock(t2Error)).toBe(false);
    expect(t1Error).toBeNull();
    expect(t2Error).toBeNull();

    // The close went through the sale routine exactly once; the probe left nothing behind
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId, playerId: lot.playerId } })).toBe(1);
    expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: 'BID_REJECTED' } })).toBe(0);
  });

  it('bid-side FK lock and endAuction complete without deadlock', async () => {
    const arena = await fx.setupArena();
    const { lot } = await fx.bidOpening(arena, 'B');
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });

    let t1Error: unknown = null;
    const t1 = prisma
      .$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${lot.id} FOR UPDATE`;
          await sleep(400);
          await tx.auctionEvent.create({
            data: { roomId: arena.roomId, auctionId: auction.id, type: 'BID_REJECTED', details: { probe: true } },
          });
          throw new Error('ROLLBACK_PROBE');
        },
        { timeout: 15000, maxWait: 5000 }
      )
      .catch((e) => {
        if (!String(e?.message).includes('ROLLBACK_PROBE')) t1Error = e;
      });

    await sleep(100);
    let t2Error: unknown = null;
    const t2 = endAuction(arena.roomId, arena.adminId).catch((e) => {
      t2Error = e;
    });
    await Promise.all([t1, t2]);

    expect(t1Error).toBeNull();
    expect(t2Error).toBeNull();
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId, playerId: lot.playerId } })).toBe(1);
  });

  it('closing operations still serialize with each other (Room lock preserved)', async () => {
    const arena = await fx.setupArena();
    await fx.setupArena(); // unrelated room: locks are per room
    const { lot } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);

    // Hold the closing-path Room lock in a probe transaction; a real close must wait for it.
    const order: string[] = [];
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${arena.roomId} FOR NO KEY UPDATE`;
        await sleep(500);
        order.push('holder-released');
      },
      { timeout: 15000, maxWait: 5000 }
    );
    await sleep(100);
    const closer = finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' }).then((r) => {
      order.push('close-done');
      return r;
    });
    const [, result] = await Promise.all([holder, closer]);

    expect(order).toEqual(['holder-released', 'close-done']);
    expect(result?.isSold).toBe(true);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId, playerId: lot.playerId } })).toBe(1);
  });

  it('concurrent real bids racing a timer close: no deadlock, authoritative winner, exactly one purchase', async () => {
    const arena = await fx.setupArena();
    const { lot } = await fx.bidOpening(arena, 'A');
    // Deadline just passed: still inside the 500 ms bid grace window
    await fx.expireCurrentLot(arena.roomId, 100);

    const errors: unknown[] = [];
    const bid = placeBid({
      roomId: arena.roomId,
      lotId: lot.id,
      teamId: arena.bidderB.teamId,
      userId: arena.bidderB.userId,
      amount: lot.basePrice + 0.5,
    }).catch((e) => {
      errors.push(e);
      return null;
    });
    const close = finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' }).catch((e) => {
      errors.push(e);
      return null;
    });
    const [bidResult, closeResult] = await Promise.all([bid, close]);

    expect(errors.filter(isDeadlock)).toHaveLength(0);

    if (bidResult) {
      // Bid won the lot lock first: anti-sniping extended the deadline, so the timer close must not sell.
      expect(bidResult.extended).toBe(true);
      expect(closeResult?.notExpired).toBe(true);
      expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
      // Force-close (admin) now sells to the authoritative winner: team B at the higher price.
      const forced = await finalizeCurrentLot(arena.roomId);
      expect(forced?.winningTeamId).toBe(arena.bidderB.teamId);
      expect(forced?.winningPrice).toBe(lot.basePrice + 0.5);
    } else {
      // Close won the lock first: the late bid was rejected and team A keeps the lot.
      expect(closeResult?.isSold).toBe(true);
      expect(closeResult?.winningTeamId).toBe(arena.bidderA.teamId);
    }

    const finalLot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(finalLot.status).toBe(LotStatus.SOLD);
    const purchases = await prisma.playerPurchase.findMany({ where: { roomId: arena.roomId, playerId: lot.playerId } });
    expect(purchases).toHaveLength(1);
    expect(purchases[0].teamId).toBe(finalLot.soldToTeamId);
    expect(purchases[0].teamId).toBe(finalLot.currentWinningTeamId);
    expect(purchases[0].price).toBe(finalLot.currentPrice);
    expect(await prisma.teamPurseTransaction.count({ where: { roomId: arena.roomId, referenceId: lot.id } })).toBe(1);
    expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: 'PLAYER_SOLD' } })).toBe(1);
  });
});
