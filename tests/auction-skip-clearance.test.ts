import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import {
  advanceAuction,
  pauseAuction,
  endAuction,
  finalizeCurrentLot,
  AuctionPausedError,
  CLEARANCE_ROUND_START_PRICE,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { POST as nextLotRoute } from '../src/app/api/rooms/[code]/auction/next/route';
import { POST as resumeUnsoldRoute } from '../src/app/api/rooms/[code]/auction/resume-unsold/route';
import { AuctionStatus, LotStatus, PlayerPosition, RoomStatus } from '@prisma/client';
import { createAuctionFixture, Arena } from './setup/auction-fixture';

/**
 * Admin Skip / Next Lot (always UNSOLD) and the admin clearance round ($0.5M start).
 * Test DB only.
 */
const fx = createAuctionFixture('sk');

async function codeOf(roomId: string) {
  return (await prisma.room.findUniqueOrThrow({ where: { id: roomId } })).code;
}
async function setLotDeadline(roomId: string, msFromNow: number) {
  const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId } });
  const at = new Date(Date.now() + msFromNow);
  await prisma.auctionLot.update({ where: { id: auction.currentLotId! }, data: { timerEndsAt: at } });
  await prisma.auction.update({ where: { roomId }, data: { timerEndsAt: at } });
  return auction.currentLotId!;
}
async function post(handler: typeof nextLotRoute, path: string, code: string, token: string, body?: unknown) {
  const res = await handler(
    new NextRequest(`http://localhost${path}`, {
      method: 'POST',
      headers: { cookie: `arena_token=${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: { code } }
  );
  return { status: res.status, body: await res.json() };
}

/** Skips every remaining scheduled lot, then ends the auction as the admin (Arena-like end state). */
async function skipAllThenEnd(arena: Arena) {
  for (let i = 0; i < 20; i++) {
    const a = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    if (a.status === AuctionStatus.AUCTION_COMPLETED) break;
    const remaining = await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: LotStatus.UPCOMING } });
    if (remaining === 0) break;
    await advanceAuction(arena.roomId, { skipCurrentLot: true });
  }
  await endAuction(arena.roomId, arena.adminId);
}

describe('Admin Skip / Next Lot and clearance round', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });
  afterAll(async () => {
    for (const r of fx.roomIds) stopLotTimer(r);
    await fx.cleanup();
  });

  // ---------------------------------------------------------------------------
  describe('Skip / Next Lot', () => {
    it.each([
      ['Rush room', undefined],
      ['legacy room', null],
    ] as const)('%s: skipping a running lot WITH bids marks it UNSOLD, charges nobody, and presents the next lot', async (_l, auctionMode) => {
      const arena = await fx.setupArena(auctionMode === undefined ? {} : { auctionMode });
      const { lot, teamId } = await fx.bidOpening(arena, 'A');
      await setLotDeadline(arena.roomId, 25_000); // bidding still running

      const res = await post(nextLotRoute, `/api/rooms/x/auction/next`, await codeOf(arena.roomId), arena.adminToken);
      expect(res.status).toBe(200);
      stopLotTimer(arena.roomId);

      const skipped = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
      expect(skipped.status).toBe(LotStatus.UNSOLD);
      expect(skipped.soldToTeamId).toBeNull();
      expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
      expect(await prisma.teamPurseTransaction.count({ where: { roomId: arena.roomId } })).toBe(0);
      expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).purse).toBe(100);
      expect(await prisma.bid.count({ where: { lotId: lot.id } })).toBe(1); // bid history kept

      const ev = await prisma.auctionEvent.findFirstOrThrow({ where: { roomId: arena.roomId, type: 'PLAYER_UNSOLD', playerId: lot.playerId } });
      expect(ev.details).toMatchObject({ closedBy: 'ADMIN_SKIP', skippedByAdmin: true, discardedBids: 1 });
      expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: 'PLAYER_SOLD' } })).toBe(0);

      const rap = await prisma.roomAuctionPlayer.findUniqueOrThrow({
        where: { roomId_playerId: { roomId: arena.roomId, playerId: lot.playerId } },
      });
      expect(rap.status).toBe('UNSOLD');
      expect(rap.isEligibleForReintroduction).toBe(true); // can return in an unsold round

      const a = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
      expect(a.status).toBe(AuctionStatus.LOT_ACTIVE);
      expect(a.currentLotId).not.toBe(lot.id);
      expect(a.currentHighestBid).toBeNull();
      expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: a.currentLotId! } })).status).toBe(LotStatus.IN_AUCTION);
    });

    it('skipping a running lot without bids marks it UNSOLD and moves on', async () => {
      const arena = await fx.setupArena();
      const lotId = await setLotDeadline(arena.roomId, 25_000);
      await advanceAuction(arena.roomId, { skipCurrentLot: true });
      expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe(LotStatus.UNSOLD);
      expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).currentLotId).not.toBe(lotId);
    });

    it('skip is refused while paused (open lot): nothing changes', async () => {
      const arena = await fx.setupArena();
      const { lot } = await fx.bidOpening(arena, 'A');
      await setLotDeadline(arena.roomId, 25_000);
      await pauseAuction(arena.roomId, arena.adminId);
      await expect(advanceAuction(arena.roomId, { skipCurrentLot: true })).rejects.toBeInstanceOf(AuctionPausedError);
      expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);
    });

    it('without the skip flag (timer/recovery path) a running lot is still left untouched', async () => {
      const arena = await fx.setupArena();
      const { lot } = await fx.bidOpening(arena, 'A');
      await setLotDeadline(arena.roomId, 25_000);
      const adv = await advanceAuction(arena.roomId);
      expect(adv.type).toBe('NEXT_LOT');
      expect((adv as any).lot.id).toBe(lot.id);
      expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);
    });

    it('a timer close after expiry still SELLS to the highest bidder (sale rules unchanged)', async () => {
      const arena = await fx.setupArena();
      const { lot, teamId } = await fx.bidOpening(arena, 'A');
      await fx.expireCurrentLot(arena.roomId);
      const r = await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
      expect(r?.isSold).toBe(true);
      expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).soldToTeamId).toBe(teamId);
    });
  });

  // ---------------------------------------------------------------------------
  describe('Clearance round', () => {
    it('once the auction has ended, neither a clearance round nor an unsold round reopens it', async () => {
      const arena = await fx.setupArena({ auctionMode: null });
      await prisma.roomSettings.update({ where: { roomId: arena.roomId }, data: { allowUnsoldReturn: false } });
      await skipAllThenEnd(arena);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.TRADING);
      const unsold = await prisma.roomAuctionPlayer.count({ where: { roomId: arena.roomId, status: 'UNSOLD' } });
      expect(unsold).toBeGreaterThan(0);
      const rounds = await prisma.auctionRound.count({ where: { roomId: arena.roomId } });

      // Phases only move forward: the room stays in trading.
      for (const body of [{ clearance: true }, undefined]) {
        const res = await post(resumeUnsoldRoute, '/api/rooms/x/auction/resume-unsold', await codeOf(arena.roomId), arena.adminToken, body);
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/cannot be reopened/);
      }
      stopLotTimer(arena.roomId);
      expect(await prisma.auctionRound.count({ where: { roomId: arena.roomId } })).toBe(rounds);
      expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.AUCTION_COMPLETED);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe(RoomStatus.TRADING);
    });

    it('only the room admin can start a clearance round', async () => {
      const arena = await fx.setupArena({ auctionMode: null });
      await skipAllThenEnd(arena);
      const before = await prisma.auctionRound.count({ where: { roomId: arena.roomId } });
      const res = await post(resumeUnsoldRoute, '/api/rooms/x/auction/resume-unsold', await codeOf(arena.roomId), arena.bidderA.token, { clearance: true });
      expect(res.status).toBe(403);
      expect(await prisma.auctionRound.count({ where: { roomId: arena.roomId } })).toBe(before);
    });
  });
});
