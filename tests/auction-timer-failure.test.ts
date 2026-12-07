import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import {
  finalizeCurrentLot,
  advanceAuction,
  AuctionStateError,
} from '../src/modules/auction/auction-state.service';
import {
  LOT_CLOSE_RETRY_POLICY,
  isTransientTransactionError,
  finalizeWithRetry,
  handleLotExpiry,
  recoverAndSyncAuction,
  getLotCloseFailure,
  isTimerActive,
  stopLotTimer,
} from '../src/server/socket/auction-timer';
import { LotStatus } from '@prisma/client';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * M2: timer/recovery failure handling when the lot-closing transaction fails.
 * Socket.IO is replaced by a capturing fake; all sale/purse assertions use real
 * rows in fuboauc_test.
 */
const fx = createAuctionFixture('tf');
const roomsWithTimers: string[] = [];

type Emit = { target: string; event: string; payload: any };

function fakeIo(participants: Array<{ userId: string }>) {
  const emits: Emit[] = [];
  const chain = (targets: string[]): any => ({
    to: (t: string) => chain([...targets, t]),
    emit: (event: string, payload: any) => {
      emits.push({ target: targets.join('+'), event, payload });
      return true;
    },
  });
  const io: any = {
    to: (t: string) => chain([t]),
    in: (_t: string) => ({
      fetchSockets: async () =>
        participants.map((p) => ({
          data: { auth: { userId: p.userId } },
          emit: (event: string, payload: any) => {
            emits.push({ target: `socket:${p.userId}`, event, payload });
            return true;
          },
        })),
    }),
  };
  const errorsFor = (userId: string) =>
    emits.filter((e) => e.target === `socket:${userId}` && e.event === 'auction:error');
  return { io, emits, errorsFor };
}

const transientError = () =>
  Object.assign(new Error('Transaction failed due to a write conflict or a deadlock. Please retry your transaction'), {
    code: 'P2034',
  });

async function saleRecords(roomId: string, lotId: string, playerId: string) {
  const [purchases, ledger, soldEvents, lot] = await Promise.all([
    prisma.playerPurchase.count({ where: { roomId, playerId } }),
    prisma.teamPurseTransaction.count({ where: { roomId, referenceId: lotId } }),
    prisma.auctionEvent.count({ where: { roomId, type: 'PLAYER_SOLD', playerId } }),
    prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } }),
  ]);
  return { purchases, ledger, soldEvents, lot };
}

describe('M2 — automatic lot-close failure handling', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });

  afterAll(async () => {
    for (const r of roomsWithTimers) stopLotTimer(r);
    await fx.cleanup();
  });

  it('classifies transient lock conflicts vs permanent errors', () => {
    expect(isTransientTransactionError(transientError())).toBe(true);
    expect(isTransientTransactionError({ code: 'P2010', meta: { code: '40P01' }, message: 'Raw query failed' })).toBe(true);
    expect(isTransientTransactionError(new Error('Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`'))).toBe(true);
    expect(isTransientTransactionError(new Error('could not serialize access due to concurrent update'))).toBe(true);
    expect(isTransientTransactionError(new AuctionStateError('Insufficient purse: X'))).toBe(false);
    expect(isTransientTransactionError(new Error('boom'))).toBe(false);
    expect(isTransientTransactionError(null)).toBe(false);
  });

  it('1. transient deadlock: bounded retry succeeds and the lot sells exactly once', async () => {
    const arena = await fx.setupArena();
    const { lot, price, teamId } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);

    let calls = 0;
    const sleeps: number[] = [];
    const attempt = await finalizeWithRetry(arena.roomId, 'TIMER', {
      finalize: async (roomId, opts) => {
        calls++;
        if (calls === 1) throw transientError();
        return finalizeCurrentLot(roomId, opts);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(attempt.ok).toBe(true);
    expect(attempt.attempts).toBe(2);
    expect(sleeps).toEqual([LOT_CLOSE_RETRY_POLICY.backoffMs[0]]);
    if (attempt.ok) {
      expect(attempt.result?.isSold).toBe(true);
      expect(attempt.result?.winningTeamId).toBe(teamId);
    }

    const r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 1, ledger: 1, soldEvents: 1 });
    expect(r.lot.status).toBe(LotStatus.SOLD);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).purse).toBeCloseTo(100 - price, 6);
  });

  it('2. repeated transient failure: exactly maxAttempts tries with backoff, then one notification', async () => {
    const arena = await fx.setupArena();
    const { lot } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);
    const { io, emits, errorsFor } = fakeIo([{ userId: arena.adminId }, { userId: arena.bidderA.userId }]);

    let calls = 0;
    const sleeps: number[] = [];
    const outcome = await handleLotExpiry(io, arena.roomId, {
      finalize: async () => {
        calls++;
        throw transientError();
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(outcome).toBe('failed');
    expect(calls).toBe(LOT_CLOSE_RETRY_POLICY.maxAttempts);
    expect(sleeps).toEqual([...LOT_CLOSE_RETRY_POLICY.backoffMs]);

    const adminErrors = errorsFor(arena.adminId);
    const memberErrors = errorsFor(arena.bidderA.userId);
    expect(adminErrors).toHaveLength(1);
    expect(memberErrors).toHaveLength(1);
    expect(adminErrors[0].payload).toMatchObject({ code: 'LOT_CLOSE_FAILED', lotId: lot.id, retriesExhausted: false });
    expect(adminErrors[0].payload.message).toMatch(/temporary database lock conflict/);
    expect(adminErrors[0].payload.message).toMatch(/Next Lot/);
    expect(memberErrors[0].payload.message).toMatch(/administrator has been notified/);
    // No sale was announced and the timer did not advance
    expect(emits.some((e) => e.event === 'auction:player-sold' || e.event === 'auction:lot-changed')).toBe(false);
    expect(getLotCloseFailure(arena.roomId)).toMatchObject({ lotId: lot.id, cycles: 1 });

    const r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 0, ledger: 0, soldEvents: 0 });
    expect(r.lot.status).toBe(LotStatus.IN_AUCTION);
  });

  it('3. permanent sale failure: no retry, admin notified with reason, sale and purse records untouched', async () => {
    const arena = await fx.setupArena();
    const { lot, price, teamId } = await fx.bidOpening(arena, 'B');
    await fx.expireCurrentLot(arena.roomId);
    await prisma.team.update({ where: { id: teamId }, data: { purse: price / 4 } });
    const { io, errorsFor } = fakeIo([{ userId: arena.adminId }, { userId: arena.bidderA.userId }]);

    let calls = 0;
    const sleeps: number[] = [];
    const outcome = await handleLotExpiry(io, arena.roomId, {
      finalize: async (roomId, opts) => {
        calls++;
        return finalizeCurrentLot(roomId, opts);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(outcome).toBe('failed');
    expect(calls).toBe(1); // permanent errors are not retried
    expect(sleeps).toEqual([]);

    const adminMsg = errorsFor(arena.adminId)[0]?.payload.message as string;
    const memberMsg = errorsFor(arena.bidderA.userId)[0]?.payload.message as string;
    expect(adminMsg).toMatch(/Insufficient purse/);
    expect(adminMsg).toMatch(/No sale was recorded and no purse was changed/);
    expect(memberMsg).not.toMatch(/purse|Bravo|\$/i); // other participants get no financial details

    const r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 0, ledger: 0, soldEvents: 0 });
    expect(r.lot.status).toBe(LotStatus.IN_AUCTION);
    expect(r.lot.soldToTeamId).toBeNull();
    expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).purse).toBeCloseTo(price / 4, 6);
    expect(await prisma.squad.count({ where: { teamId } })).toBe(0);
  });

  it('4. recovery polling after a failed close is bounded (cooldown + max cycles) and never floods', async () => {
    const arena = await fx.setupArena();
    roomsWithTimers.push(arena.roomId);
    const { lot, price, teamId } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);
    await prisma.team.update({ where: { id: teamId }, data: { purse: price / 4 } });
    const { io, errorsFor } = fakeIo([{ userId: arena.adminId }]);

    let calls = 0;
    const finalize = async (roomId: string, opts: any) => {
      calls++;
      return finalizeCurrentLot(roomId, opts);
    };
    let clock = 1_000_000;
    const deps = { finalize, sleep: async () => {}, now: () => clock };

    // Cycle 1 (timer)
    expect(await handleLotExpiry(io, arena.roomId, deps)).toBe('failed');
    expect(calls).toBe(1);

    // Clients poll every 5 s: inside the cooldown nothing is retried or re-notified
    for (let i = 0; i < 5; i++) {
      clock += 5_000;
      await recoverAndSyncAuction(io, arena.roomId, deps);
    }
    expect(clock - 1_000_000).toBeLessThan(LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs);
    expect(calls).toBe(1);
    expect(errorsFor(arena.adminId)).toHaveLength(1);

    // After the cooldown recovery tries again (cycle 2), then cycle 3 exhausts automatic retries
    clock += LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs;
    await recoverAndSyncAuction(io, arena.roomId, deps);
    expect(calls).toBe(2);
    clock += LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs;
    await recoverAndSyncAuction(io, arena.roomId, deps);
    expect(calls).toBe(3);

    const adminErrors = errorsFor(arena.adminId);
    expect(adminErrors).toHaveLength(LOT_CLOSE_RETRY_POLICY.maxAutomaticCycles);
    expect(adminErrors[adminErrors.length - 1].payload.retriesExhausted).toBe(true);
    expect(adminErrors[adminErrors.length - 1].payload.message).toMatch(/Automatic retries have stopped/);

    // Exhausted: no further automatic attempts no matter how long clients keep polling
    for (let i = 0; i < 10; i++) {
      clock += LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs * 2;
      await recoverAndSyncAuction(io, arena.roomId, deps);
    }
    expect(calls).toBe(3);
    expect(errorsFor(arena.adminId)).toHaveLength(LOT_CLOSE_RETRY_POLICY.maxAutomaticCycles);

    // Nothing was ever written
    const r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 0, ledger: 0, soldEvents: 0 });
    expect(r.lot.status).toBe(LotStatus.IN_AUCTION);
  });

  it('5. after a failed close the lot is recoverable without duplicate sales or events', async () => {
    const arena = await fx.setupArena();
    roomsWithTimers.push(arena.roomId);
    const { lot, price, teamId } = await fx.bidOpening(arena, 'A');
    await fx.expireCurrentLot(arena.roomId);
    const { io, emits } = fakeIo([{ userId: arena.adminId }]);

    let clock = 2_000_000;
    // Timer cycle fails transiently on every attempt
    expect(
      await handleLotExpiry(io, arena.roomId, {
        finalize: async () => {
          throw transientError();
        },
        sleep: async () => {},
        now: () => clock,
      })
    ).toBe('failed');

    // Recovery after the cooldown uses the real sale routine and succeeds
    clock += LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs;
    await recoverAndSyncAuction(io, arena.roomId, { sleep: async () => {}, now: () => clock });

    let r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 1, ledger: 1, soldEvents: 1 });
    expect(r.lot.status).toBe(LotStatus.SOLD);
    expect(r.lot.soldToTeamId).toBe(teamId);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).purse).toBeCloseTo(100 - price, 6);
    expect(getLotCloseFailure(arena.roomId)).toBeUndefined(); // success (and the new lot's timer) cleared it
    expect(emits.filter((e) => e.event === 'auction:player-sold')).toHaveLength(1);
    expect(emits.filter((e) => e.event === 'auction:lot-changed')).toHaveLength(1);

    // Further recovery / timer / admin-advance calls do not sell or announce again
    await recoverAndSyncAuction(io, arena.roomId, { now: () => (clock += 60_000) });
    await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
    await advanceAuction(arena.roomId); // next lot still running -> idempotent
    r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 1, ledger: 1, soldEvents: 1 });
    expect(emits.filter((e) => e.event === 'auction:player-sold')).toHaveLength(1);
    stopLotTimer(arena.roomId);
  });

  it('5b. after exhausted retries the admin Next Lot path still recovers the lot exactly once', async () => {
    const arena = await fx.setupArena();
    roomsWithTimers.push(arena.roomId);
    const { lot, price, teamId } = await fx.bidOpening(arena, 'B');
    await fx.expireCurrentLot(arena.roomId);
    await prisma.team.update({ where: { id: teamId }, data: { purse: price / 4 } });
    const { io } = fakeIo([{ userId: arena.adminId }]);

    let clock = 3_000_000;
    const deps = { sleep: async () => {}, now: () => clock };
    await handleLotExpiry(io, arena.roomId, deps);
    for (let i = 0; i < LOT_CLOSE_RETRY_POLICY.maxAutomaticCycles; i++) {
      clock += LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs;
      await recoverAndSyncAuction(io, arena.roomId, deps);
    }
    expect(getLotCloseFailure(arena.roomId)?.cycles).toBe(LOT_CLOSE_RETRY_POLICY.maxAutomaticCycles);

    // Data corrected; admin uses Next Lot (not gated by the automatic-retry limit)
    await prisma.team.update({ where: { id: teamId }, data: { purse: 100 } });
    await advanceAuction(arena.roomId);

    const r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 1, ledger: 1, soldEvents: 1 });
    expect(r.lot.status).toBe(LotStatus.SOLD);
  });

  it('6. anti-sniping is preserved: an extended lot is not closed and the timer is restarted', async () => {
    const arena = await fx.setupArena();
    roomsWithTimers.push(arena.roomId);
    const { lot } = await fx.bidOpening(arena, 'A');
    // Auction row looks expired, but the authoritative lot deadline was extended by a late bid.
    await prisma.auction.update({ where: { roomId: arena.roomId }, data: { timerEndsAt: new Date(Date.now() - 1000) } });
    await prisma.auctionLot.update({ where: { id: lot.id }, data: { timerEndsAt: new Date(Date.now() + 9000) } });
    const { io, emits } = fakeIo([{ userId: arena.adminId }]);

    const outcome = await handleLotExpiry(io, arena.roomId);
    expect(outcome).toBe('not-expired');
    expect(isTimerActive(arena.roomId)).toBe(true);
    stopLotTimer(arena.roomId);

    expect(emits.some((e) => e.event === 'auction:error' || e.event === 'auction:player-unsold')).toBe(false);
    const r = await saleRecords(arena.roomId, lot.id, lot.playerId);
    expect(r).toMatchObject({ purchases: 0, ledger: 0, soldEvents: 0 });
    expect(r.lot.status).toBe(LotStatus.IN_AUCTION);
  });
});
