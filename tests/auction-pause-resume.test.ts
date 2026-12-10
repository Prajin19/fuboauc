import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import {
  pauseAuction,
  resumeAuction,
  advanceAuction,
  endAuction,
  finalizeCurrentLot,
  AuctionPausedError,
} from '../src/modules/auction/auction-state.service';
import { placeBid, getDynamicBidIncrement } from '../src/modules/auction/bidding.service';
import { handleLotExpiry, recoverAndSyncAuction, stopLotTimer, isTimerActive } from '../src/server/socket/auction-timer';
import { POST as nextLotRoute } from '../src/app/api/rooms/[code]/auction/next/route';
import { AuctionStatus, LotStatus, RoomStatus } from '@prisma/client';
import { createAuctionFixture, Arena } from './setup/auction-fixture';

/**
 * Pause/resume concurrency and state consistency. Test DB only.
 */
// The largest purse a room allows: with $100M, the money kept back for a legal eleven sometimes
// refused the opening bid or the next raise on a randomly drawn pool.
const PURSE = 1000;
const fx = createAuctionFixture('pz', { initialPurse: PURSE });
// Tests that race on several fresh rooms in a row take 9-18 s on this machine: more than the
// default 20 s limit allows under load.
const SLOW_RACE_TIMEOUT_MS = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeIo() {
  const emits: Array<{ event: string; payload: any }> = [];
  const chain = (): any => ({ to: () => chain(), emit: (event: string, payload: any) => (emits.push({ event, payload }), true) });
  return { io: { to: () => chain(), in: () => ({ fetchSockets: async () => [] }) } as any, emits };
}

async function setLotDeadline(roomId: string, msFromNow: number) {
  const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId } });
  const at = new Date(Date.now() + msFromNow);
  await prisma.auctionLot.update({ where: { id: auction.currentLotId! }, data: { timerEndsAt: at } });
  await prisma.auction.update({ where: { roomId }, data: { timerEndsAt: at } });
  return auction.currentLotId!;
}

/** Only the lot's own deadline (pause does not move it): simulates a long pause. */
async function expireLotOnly(lotId: string) {
  await prisma.auctionLot.update({ where: { id: lotId }, data: { timerEndsAt: new Date(Date.now() - 5000) } });
}

async function state(roomId: string, lotId: string) {
  const [auction, lot, purchases, sold, unsold] = await Promise.all([
    prisma.auction.findUniqueOrThrow({ where: { roomId } }),
    prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } }),
    prisma.playerPurchase.count({ where: { roomId } }),
    prisma.auctionEvent.count({ where: { roomId, type: 'PLAYER_SOLD' } }),
    prisma.auctionEvent.count({ where: { roomId, type: 'PLAYER_UNSOLD' } }),
  ]);
  return { auction, lot, purchases, sold, unsold };
}

/** Never "paused while pointing at a closed lot", never "isPaused with a non-paused status". */
function expectConsistent(s: Awaited<ReturnType<typeof state>>) {
  const paused = s.auction.isPaused || s.auction.status === AuctionStatus.AUCTION_PAUSED;
  if (paused) {
    expect(s.auction.isPaused).toBe(true);
    expect(s.auction.status).toBe(AuctionStatus.AUCTION_PAUSED);
    expect(s.lot.status).toBe(LotStatus.IN_AUCTION);
    expect(s.auction.remainingSeconds).toBeGreaterThanOrEqual(1);
  }
}

describe('Auction pause/resume concurrency and consistency', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });
  afterAll(async () => {
    for (const r of fx.roomIds) stopLotTimer(r);
    await fx.cleanup();
  });

  // ---------------------------------------------------------------------------
  describe.each([
    ['Rush room', undefined],
    ['legacy room (auctionMode = null)', null],
  ] as const)('%s', (_label, auctionMode) => {
    it('1. Next Lot during a long pause is rejected and nothing is closed or charged', async () => {
      const arena = await fx.setupArena(auctionMode === undefined ? {} : { auctionMode });
      await fx.bidOpening(arena, 'A');
      const lotId = await setLotDeadline(arena.roomId, 20_000);
      await pauseAuction(arena.roomId, arena.adminId);
      await expireLotOnly(lotId); // the pause outlasted the remaining time
      const before = await state(arena.roomId, lotId);

      await expect(advanceAuction(arena.roomId)).rejects.toBeInstanceOf(AuctionPausedError);

      // Same through the REST Next Lot route
      const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
      const res = await nextLotRoute(
        new NextRequest(`http://localhost/api/rooms/${code}/auction/next`, {
          method: 'POST',
          headers: { cookie: `arena_token=${arena.adminToken}` },
        }),
        { params: { code } }
      );
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/paused/i);
      stopLotTimer(arena.roomId);

      const after = await state(arena.roomId, lotId);
      expect(after.lot.status).toBe(LotStatus.IN_AUCTION);
      expect(after.purchases).toBe(0);
      expect(after.sold).toBe(0);
      expect(after.auction.status).toBe(AuctionStatus.AUCTION_PAUSED);
      expect(after.auction.version).toBe(before.auction.version);
      expectConsistent(after);
    });

    it('3. pause racing a timer close: either sold and pause refused, or paused and nothing sold', async () => {
      for (let i = 0; i < 4; i++) {
        const arena = await fx.setupArena(auctionMode === undefined ? {} : { auctionMode });
        await fx.bidOpening(arena, 'A');
        const lotId = await setLotDeadline(arena.roomId, 120);

        const pauseDelay = Math.floor(Math.random() * 240);
        const closeDelay = Math.floor(Math.random() * 240);
        const [pause, close] = await Promise.allSettled([
          sleep(pauseDelay).then(() => pauseAuction(arena.roomId, arena.adminId)),
          sleep(closeDelay).then(async () => {
            // The timer keeps trying until the lot closes or is reported live (paused/not expired)
            for (;;) {
              const r = await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
              const a = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
              if (!r?.notExpired || a.isPaused) return r;
              await sleep(30);
            }
          }),
        ]);
        expect(close.status).toBe('fulfilled');

        const s = await state(arena.roomId, lotId);
        expectConsistent(s);
        if (pause.status === 'fulfilled') {
          // Paused first: the lot stays open and nobody was charged
          expect(s.lot.status).toBe(LotStatus.IN_AUCTION);
          expect(s.purchases).toBe(0);
          expect(s.sold).toBe(0);
        } else {
          // Closed first: the pause was refused and the sale is intact
          expect((pause as PromiseRejectedResult).reason.message).toMatch(/closing|not open|active lot/);
          expect(s.lot.status).toBe(LotStatus.SOLD);
          expect(s.purchases).toBe(1);
          expect(s.sold).toBe(1);
          expect(s.auction.isPaused).toBe(false);
          expect(s.auction.status).toBe(AuctionStatus.LOT_SOLD);
        }
      }
    }, SLOW_RACE_TIMEOUT_MS);
  });

  // ---------------------------------------------------------------------------
  it('2. timer and recovery closes do nothing while paused; the timer stops', async () => {
    const arena = await fx.setupArena();
    await fx.bidOpening(arena, 'A');
    const lotId = await setLotDeadline(arena.roomId, 20_000);
    await pauseAuction(arena.roomId, arena.adminId);
    await expireLotOnly(lotId);
    // The auction row's deadline also looks expired to a stale timer tick
    await prisma.auction.update({ where: { roomId: arena.roomId }, data: { timerEndsAt: new Date(Date.now() - 5000) } });
    const before = await state(arena.roomId, lotId);

    const direct = await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
    expect(direct?.notExpired).toBe(true);

    const { io, emits } = fakeIo();
    expect(await handleLotExpiry(io, arena.roomId)).toBe('not-expired');
    await sleep(1300); // restarted timer ticks once, sees the pause and stops
    expect(isTimerActive(arena.roomId)).toBe(false);

    await recoverAndSyncAuction(io, arena.roomId);

    const after = await state(arena.roomId, lotId);
    expect(after.lot.status).toBe(LotStatus.IN_AUCTION);
    expect(after.purchases).toBe(0);
    expect(after.sold + after.unsold).toBe(0);
    expect(after.auction.version).toBe(before.auction.version);
    expect(emits.some((e) => e.event === 'auction:player-sold' || e.event === 'auction:player-unsold')).toBe(false);
    expectConsistent(after);
  });

  it('4. pause racing a bid: the stored time includes any accepted bid, and no bid lands after the pause', async () => {
    for (let i = 0; i < 3; i++) {
      const arena = await fx.setupArena();
      const { lot, price } = await fx.bidOpening(arena, 'A');
      await setLotDeadline(arena.roomId, 3000); // inside the 5 s anti-sniping window

      // Always a valid next bid, whatever the drawn price tier (Rush: +0.5/+1/+2 by price)
      const settings = await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: arena.roomId } });
      const nextBid = price + getDynamicBidIncrement(price, settings.auctionMode, settings.bidIncrement);

      const [bid, pause] = await Promise.allSettled([
        placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderB.teamId, userId: arena.bidderB.userId, amount: nextBid }),
        pauseAuction(arena.roomId, arena.adminId),
      ]);
      expect(pause.status).toBe('fulfilled');
      const paused = (pause as PromiseFulfilledResult<any>).value;
      const bids = await prisma.bid.findMany({ where: { lotId: lot.id }, orderBy: { timestamp: 'asc' } });

      if (bid.status === 'fulfilled') {
        // Bid committed first: its anti-sniping extension (~10 s) is what pause stored
        expect((bid as PromiseFulfilledResult<any>).value.extended).toBe(true);
        expect(paused.remainingSeconds).toBeGreaterThanOrEqual(8);
        expect(bids).toHaveLength(2);
        expect(bids[1].timestamp.getTime()).toBeLessThanOrEqual(paused.pausedAt.getTime());
      } else {
        // Pause committed first: the bid was refused
        expect((bid as PromiseRejectedResult).reason.message).toMatch(/paused/i);
        expect(paused.remainingSeconds).toBeLessThanOrEqual(4);
        expect(bids).toHaveLength(1);
      }
      expectConsistent(await state(arena.roomId, lot.id));
    }
  }, SLOW_RACE_TIMEOUT_MS);

  it('5. pause then Resume continues the same lot with its stored time; lot and auction deadlines match', async () => {
    const arena = await fx.setupArena();
    await fx.bidOpening(arena, 'A');
    const lotId = await setLotDeadline(arena.roomId, 20_000);

    const paused = await pauseAuction(arena.roomId, arena.adminId);
    expect(paused.remainingSeconds).toBeGreaterThanOrEqual(19);
    expect(paused.remainingSeconds).toBeLessThanOrEqual(20);
    await sleep(300);

    const resumedAt = Date.now();
    const resumed = await resumeAuction(arena.roomId, arena.adminId);
    const s = await state(arena.roomId, lotId);
    expect(resumed.currentLotId).toBe(lotId);
    expect(s.auction.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(s.auction.isPaused).toBe(false);
    expect(s.auction.pausedAt).toBeNull();
    expect(s.auction.remainingSeconds).toBeNull();
    expect(s.lot.timerEndsAt!.getTime()).toBe(s.auction.timerEndsAt!.getTime());
    const remaining = s.lot.timerEndsAt!.getTime() - resumedAt;
    expect(remaining).toBeGreaterThan((paused.remainingSeconds! - 1) * 1000);
    expect(remaining).toBeLessThanOrEqual(paused.remainingSeconds! * 1000 + 1000);
  });

  it('6a. Resume racing Next Lot leaves lot and auction deadlines equal and the lot open', async () => {
    for (let i = 0; i < 3; i++) {
      const arena = await fx.setupArena();
      await fx.bidOpening(arena, 'A');
      const lotId = await setLotDeadline(arena.roomId, 20_000);
      await pauseAuction(arena.roomId, arena.adminId);

      const [resume, advance] = await Promise.allSettled([
        resumeAuction(arena.roomId, arena.adminId),
        advanceAuction(arena.roomId),
      ]);
      expect(resume.status).toBe('fulfilled');
      if (advance.status === 'rejected') {
        expect((advance as PromiseRejectedResult).reason).toBeInstanceOf(AuctionPausedError);
      } else {
        expect((advance as PromiseFulfilledResult<any>).value.lot.id).toBe(lotId); // idempotent: lot still running
      }

      const s = await state(arena.roomId, lotId);
      expect(s.lot.status).toBe(LotStatus.IN_AUCTION);
      expect(s.auction.currentLotId).toBe(lotId);
      expect(s.auction.status).toBe(AuctionStatus.LOT_ACTIVE);
      expect(s.auction.isPaused).toBe(false);
      expect(s.lot.timerEndsAt!.getTime()).toBe(s.auction.timerEndsAt!.getTime());
    }
  }, SLOW_RACE_TIMEOUT_MS);

  it('6b. Resume on inconsistent state (closed current lot) returns a recoverable error and changes nothing', async () => {
    const arena = await fx.setupArena();
    await fx.bidOpening(arena, 'A');
    const lotId = await setLotDeadline(arena.roomId, 20_000);
    await pauseAuction(arena.roomId, arena.adminId);
    // Simulate pre-fix inconsistent data: paused auction pointing at a closed lot
    await prisma.auctionLot.update({ where: { id: lotId }, data: { status: LotStatus.UNSOLD } });
    const before = await state(arena.roomId, lotId);

    await expect(resumeAuction(arena.roomId, arena.adminId)).rejects.toThrow(/already closed.*Next Lot.*vote to stop/);
    const after = await state(arena.roomId, lotId);
    expect(after.auction).toEqual(before.auction); // pause flags NOT silently cleared
    expect(after.lot).toEqual(before.lot); // closed lot NOT modified

    // Recoverable: ending the auction (the teams' Stop vote) still finishes it
    const ended = await endAuction(arena.roomId, arena.adminId);
    expect(ended.alreadyCompleted).toBe(false);
    const final = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(final.status).toBe(AuctionStatus.AUCTION_COMPLETED);
    expect(final.isPaused).toBe(false);
  });

  it('6c. paused auction whose current lot already SOLD: Resume points to Next Lot, and Next Lot continues safely', async () => {
    const arena = await fx.setupArena();
    const { lot, price, teamId } = await fx.bidOpening(arena, 'A');
    await setLotDeadline(arena.roomId, 20_000);
    await pauseAuction(arena.roomId, arena.adminId);
    // Reproduce the pre-fix inconsistent state with REAL sale records: a forced close of the
    // paused lot (the old race), leaving the auction paused on a SOLD lot.
    const forced = await finalizeCurrentLot(arena.roomId);
    expect(forced?.isSold).toBe(true);
    await prisma.auction.update({
      where: { roomId: arena.roomId },
      data: { status: AuctionStatus.AUCTION_PAUSED, isPaused: true },
    });
    const purchasesBefore = await prisma.playerPurchase.findMany({ where: { roomId: arena.roomId } });
    const ledgerBefore = await prisma.teamPurseTransaction.findMany({ where: { roomId: arena.roomId } });
    const soldLotBefore = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });

    // Resume refuses and names the safe way forward, changing nothing
    await expect(resumeAuction(arena.roomId, arena.adminId)).rejects.toThrow(/already closed.*Next Lot/);
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).isPaused).toBe(true);

    // Next Lot (REST) continues: next lot activated, pause cleared, sale untouched
    const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    const res = await nextLotRoute(
      new NextRequest(`http://localhost/api/rooms/${code}/auction/next`, {
        method: 'POST',
        headers: { cookie: `arena_token=${arena.adminToken}` },
      }),
      { params: { code } }
    );
    expect(res.status).toBe(200);
    stopLotTimer(arena.roomId);

    const a = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(a.currentLotId).not.toBe(lot.id);
    expect(a.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(a.isPaused).toBe(false);
    expect(a.pausedAt).toBeNull();
    expect(a.remainingSeconds).toBeNull();
    const nextLot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: a.currentLotId! } });
    expect(nextLot.status).toBe(LotStatus.IN_AUCTION);
    expect(nextLot.timerEndsAt!.getTime()).toBe(a.timerEndsAt!.getTime());

    expect(await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).toEqual(soldLotBefore);
    expect(await prisma.playerPurchase.findMany({ where: { roomId: arena.roomId } })).toEqual(purchasesBefore);
    expect(await prisma.teamPurseTransaction.findMany({ where: { roomId: arena.roomId } })).toEqual(ledgerBefore);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).purse).toBeCloseTo(PURSE - price, 6);
  });

  it('6d. paused auction whose current lot is UNSOLD: Next Lot continues without charging anyone', async () => {
    const arena = await fx.setupArena();
    const lotId = await setLotDeadline(arena.roomId, 20_000);
    await pauseAuction(arena.roomId, arena.adminId);
    await finalizeCurrentLot(arena.roomId); // forced close of the paused, bid-less lot -> UNSOLD
    await prisma.auction.update({
      where: { roomId: arena.roomId },
      data: { status: AuctionStatus.AUCTION_PAUSED, isPaused: true },
    });

    const adv = await advanceAuction(arena.roomId);
    expect(adv.type).not.toBe('AUCTION_COMPLETED');
    const a = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(a.currentLotId).not.toBe(lotId);
    expect(a.isPaused).toBe(false);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe(LotStatus.UNSOLD);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
  });

  it('7. pausing an expired, not-yet-closed lot is refused and nothing changes', async () => {
    const arena = await fx.setupArena();
    await fx.bidOpening(arena, 'A');
    const lot = await fx.expireCurrentLot(arena.roomId);
    const before = await state(arena.roomId, lot.id);

    await expect(pauseAuction(arena.roomId, arena.adminId)).rejects.toThrow(/closing/);
    const after = await state(arena.roomId, lot.id);
    expect(after.auction).toEqual(before.auction);
    expect(after.lot).toEqual(before.lot);
  });

  it('8. End Auction while paused closes the lot through the sale routine and clears the pause', async () => {
    const arena = await fx.setupArena();
    const { lot, price, teamId } = await fx.bidOpening(arena, 'A');
    await setLotDeadline(arena.roomId, 20_000);
    await pauseAuction(arena.roomId, arena.adminId);

    await endAuction(arena.roomId, arena.adminId);
    const s = await state(arena.roomId, lot.id);
    expect(s.lot.status).toBe(LotStatus.SOLD);
    expect(s.lot.soldToTeamId).toBe(teamId);
    expect(s.purchases).toBe(1);
    expect(await prisma.teamPurseTransaction.count({ where: { roomId: arena.roomId, referenceId: lot.id } })).toBe(1);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).purse).toBeCloseTo(PURSE - price, 6);
    expect(s.auction.status).toBe(AuctionStatus.AUCTION_COMPLETED);
    expect(s.auction.isPaused).toBe(false);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.TRADING);
  });

  it('activating a new lot always clears stale pause fields', async () => {
    const arena = await fx.setupArena();
    const lotId = (await fx.expireCurrentLot(arena.roomId)).id;
    // Stale pause bookkeeping on a non-paused auction (e.g. left by pre-fix data)
    await prisma.auction.update({
      where: { roomId: arena.roomId },
      data: { pausedAt: new Date(), remainingSeconds: 7 },
    });

    const adv = await advanceAuction(arena.roomId);
    expect(adv.type).not.toBe('AUCTION_COMPLETED');
    const a = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(a.currentLotId).not.toBe(lotId);
    expect(a.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(a.isPaused).toBe(false);
    expect(a.pausedAt).toBeNull();
    expect(a.remainingSeconds).toBeNull();
  });
});
