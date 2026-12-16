import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';
import {
  finalizeCurrentLot,
  advanceAuction,
  getAuctionSnapshot,
  AuctionStateError,
  AuctionPausedError,
  FinalizeLotResult,
  LotCloseSource,
} from '@/modules/auction/auction-state.service';
import { toScoutingPlayerDto } from '@/modules/players/scouting-dto';
import { AuctionStatus, RoomStatus } from '@prisma/client';
import { getSocketServer } from './index';

/**
 * Callbacks for what happens around the lot timer without importing those modules here
 * (they import this one): auction votes re-check whenever a lot's countdown starts (a new,
 * resumed or restored lot), and a completed auction hands over to the automatic room phases.
 * Wired up when the socket server starts.
 */
export interface AuctionLifecycleHooks {
  onLotChanged?: (io: SocketIOServer, roomId: string) => unknown;
  onAuctionCompleted?: (io: SocketIOServer, roomId: string) => unknown;
  /** A bid was placed on the live lot (by any team, through any route). */
  onBidPlaced?: (io: SocketIOServer, roomId: string, lotId: string, teamId: string, amount: number) => unknown;
  /** A lot was just closed, sold or unsold (before the pause that leads to the next lot). */
  onLotClosed?: (io: SocketIOServer, roomId: string, result: FinalizeLotResult) => unknown;
}
const globalForHooks = globalThis as unknown as { __auctionLifecycleHooks?: AuctionLifecycleHooks };
const lifecycleHooks: AuctionLifecycleHooks = (globalForHooks.__auctionLifecycleHooks ??= {});

export function setAuctionLifecycleHooks(hooks: AuctionLifecycleHooks) {
  Object.assign(lifecycleHooks, hooks);
}

/** Runs the onBidPlaced hook (see auction-votes onBidPlaced). */
export function notifyBidPlaced(io: SocketIOServer, roomId: string, lotId: string, teamId: string, amount: number) {
  void Promise.resolve()
    .then(() => lifecycleHooks.onBidPlaced?.(io, roomId, lotId, teamId, amount))
    .catch((err) => console.error(`[AuctionTimer] Bid hook failed for room ${roomId}:`, err));
}

function sanitizeLot(lot: any) {
  if (!lot) return lot;
  if (lot.player) {
    return {
      ...lot,
      player: toScoutingPlayerDto(lot.player),
    };
  }
  return lot;
}

interface ActiveAuctionTimer {
  interval: NodeJS.Timeout;
  roomId: string;
}

const globalForTimers = globalThis as unknown as {
  __activeAuctionTimers: Map<string, ActiveAuctionTimer> | undefined;
};

if (!globalForTimers.__activeAuctionTimers) {
  globalForTimers.__activeAuctionTimers = new Map<string, ActiveAuctionTimer>();
}

const activeTimers = globalForTimers.__activeAuctionTimers;

// Rooms showing a closed lot's result before announceLotClosed moves to the next lot. Shared like
// the timers: a state request during that pause must not advance the auction early.
const globalForResultPauses = globalThis as unknown as { __auctionResultPauses: Set<string> | undefined };
if (!globalForResultPauses.__auctionResultPauses) globalForResultPauses.__auctionResultPauses = new Set<string>();
const resultPauses = globalForResultPauses.__auctionResultPauses;

// ---------------------------------------------------------------------------
// Automatic lot-close failure handling (M2)
// ---------------------------------------------------------------------------

/**
 * Bounded retry policy for closing an expired lot automatically (timer / recovery).
 * Only the transactional sale routine (finalizeCurrentLot -> closeLotInTransaction)
 * ever closes a lot; this policy only decides WHEN to call it again.
 */
export const LOT_CLOSE_RETRY_POLICY = {
  /** Attempts per close cycle: 1 initial + 2 retries, for transient lock conflicts only. */
  maxAttempts: 3,
  /** Wait before retry #1 and retry #2 (ms). */
  backoffMs: [250, 750] as readonly number[],
  /** Minimum gap between automatic close cycles triggered by recovery polling (ms). */
  recoveryCooldownMs: 30_000,
  /** Automatic close cycles per lot (timer + recovery) before waiting for an admin action. */
  maxAutomaticCycles: 3,
} as const;

/** Postgres deadlock / serialization failure, or Prisma transaction write-conflict. */
export function isTransientTransactionError(err: unknown): boolean {
  const e = err as any;
  if (!e) return false;
  if (e.code === 'P2034') return true;
  if (e.code === '40P01' || e.code === '40001') return true;
  if (e.meta?.code === '40P01' || e.meta?.code === '40001') return true;
  return /\b40P01\b|\b40001\b|deadlock detected|could not serialize access/i.test(String(e.message ?? ''));
}

interface LotCloseFailureState {
  lotId: string;
  /** Failed automatic close cycles for this lot. */
  cycles: number;
  lastFailureAt: number;
}

const globalForCloseFailures = globalThis as unknown as {
  __lotCloseFailures: Map<string, LotCloseFailureState> | undefined;
};
if (!globalForCloseFailures.__lotCloseFailures) {
  globalForCloseFailures.__lotCloseFailures = new Map<string, LotCloseFailureState>();
}
const lotCloseFailures = globalForCloseFailures.__lotCloseFailures;

export function getLotCloseFailure(roomId: string): LotCloseFailureState | undefined {
  return lotCloseFailures.get(roomId);
}

export function clearLotCloseFailure(roomId: string): void {
  lotCloseFailures.delete(roomId);
}

export interface LotCloseDeps {
  finalize: typeof finalizeCurrentLot;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

const defaultLotCloseDeps: LotCloseDeps = {
  finalize: finalizeCurrentLot,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

export type LotCloseAttempt =
  | { ok: true; result: FinalizeLotResult | null; attempts: number }
  | { ok: false; error: unknown; transient: boolean; attempts: number };

/**
 * One automatic close cycle: calls the transactional sale routine, retrying ONLY
 * transient lock conflicts with short backoff, at most LOT_CLOSE_RETRY_POLICY.maxAttempts
 * times. Never throws; permanent errors return immediately without retry.
 */
export async function finalizeWithRetry(
  roomId: string,
  source: LotCloseSource,
  deps: Partial<LotCloseDeps> = {}
): Promise<LotCloseAttempt> {
  const d = { ...defaultLotCloseDeps, ...deps };
  const { maxAttempts, backoffMs } = LOT_CLOSE_RETRY_POLICY;

  for (let attempt = 1; ; attempt++) {
    try {
      const result = await d.finalize(roomId, { requireExpired: true, source });
      return { ok: true, result, attempts: attempt };
    } catch (error) {
      const transient = isTransientTransactionError(error);
      if (!transient || attempt >= maxAttempts) {
        return { ok: false, error, transient, attempts: attempt };
      }
      await d.sleep(backoffMs[Math.min(attempt - 1, backoffMs.length - 1)]);
    }
  }
}

/**
 * Whether recovery polling may start another automatic close cycle for this lot.
 * Prevents an unbounded retry loop driven by clients polling auction state.
 */
export function shouldAttemptAutomaticClose(roomId: string, lotId: string, now: number = Date.now()): boolean {
  const failure = lotCloseFailures.get(roomId);
  if (!failure || failure.lotId !== lotId) return true;
  if (failure.cycles >= LOT_CLOSE_RETRY_POLICY.maxAutomaticCycles) return false;
  return now - failure.lastFailureAt >= LOT_CLOSE_RETRY_POLICY.recoveryCooldownMs;
}

function describeCloseError(error: unknown, transient: boolean): string {
  if (error instanceof AuctionStateError) return error.message;
  if (transient) return 'temporary database lock conflict';
  return 'unexpected server error';
}

/**
 * Records a failed automatic close cycle, logs it once, and notifies the auction room
 * through the existing `auction:error` event: the admin gets the reason and next steps,
 * other participants get a neutral notice. At most one notification per failed cycle,
 * and cycles are bounded, so clients and logs cannot be flooded.
 */
export async function reportLotCloseFailure(
  io: SocketIOServer | null,
  roomId: string,
  lotId: string,
  attempt: Extract<LotCloseAttempt, { ok: false }>,
  now: number = Date.now()
): Promise<LotCloseFailureState> {
  const previous = lotCloseFailures.get(roomId);
  const cycles = previous && previous.lotId === lotId ? previous.cycles + 1 : 1;
  const state: LotCloseFailureState = { lotId, cycles, lastFailureAt: now };
  lotCloseFailures.set(roomId, state);

  const { maxAutomaticCycles } = LOT_CLOSE_RETRY_POLICY;
  const exhausted = cycles >= maxAutomaticCycles;
  const reason = describeCloseError(attempt.error, attempt.transient);

  console.error(
    `[AuctionTimer] Automatic close failed for room ${roomId}, lot ${lotId} ` +
      `(cycle ${cycles}/${maxAutomaticCycles}, ${attempt.attempts} attempt(s), ` +
      `${attempt.transient ? 'transient' : 'permanent'}): ${(attempt.error as any)?.message ?? attempt.error}`
  );

  if (!io) return state;

  try {
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { adminId: true } });
    const sockets = await io.in(`auction:${roomId}`).fetchSockets();

    const base = {
      roomId,
      lotId,
      code: 'LOT_CLOSE_FAILED',
      retriesExhausted: exhausted,
    };
    const adminPayload = {
      ...base,
      message:
        `The current lot could not be closed automatically (${reason}). No sale was recorded and no purse was changed. ` +
        (exhausted
          ? 'Automatic retries have stopped: use "Next Lot" to retry, or the teams can vote to stop the auction.'
          : 'The server will retry shortly; you can also use "Next Lot" to retry now.'),
    };
    const memberPayload = {
      ...base,
      message: 'The current lot could not be closed yet. The administrator has been notified; no sale has been recorded.',
    };

    for (const s of sockets) {
      const isAdmin = Boolean(room && (s.data as any)?.auth?.userId === room.adminId);
      s.emit('auction:error', isAdmin ? adminPayload : memberPayload);
    }
  } catch (notifyErr: any) {
    console.error(`[AuctionTimer] Failed to notify room ${roomId} about close failure:`, notifyErr?.message);
  }

  return state;
}

/**
 * Checks whether an authoritative timer is currently running in memory for a room.
 */
export function isTimerActive(roomId: string): boolean {
  return activeTimers.has(roomId);
}

/**
 * Starts or restarts the authoritative server countdown timer for a room's active lot.
 */
export function startLotTimer(io: SocketIOServer, roomId: string) {
  // Clear any existing timer for this room
  stopLotTimer(roomId);
  // A running countdown means the lot is live (new lot, resumed, or extended): reset failure tracking.
  clearLotCloseFailure(roomId);

  const interval = setInterval(async () => {
    try {
      const auction = await prisma.auction.findUnique({
        where: { roomId },
      });

      if (!auction || auction.status !== AuctionStatus.LOT_ACTIVE || auction.isPaused) {
        stopLotTimer(roomId);
        return;
      }

      if (!auction.timerEndsAt) {
        stopLotTimer(roomId);
        return;
      }

      const now = new Date();
      const remainingMs = auction.timerEndsAt.getTime() - now.getTime();
      const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000));

      // Broadcast tick every second
      io.to(`auction:${roomId}`).emit('auction:timer-updated', {
        roomId,
        remainingSeconds,
        timerEndsAt: auction.timerEndsAt.toISOString(),
        isUrgent: remainingSeconds <= 5,
      });

      // Check if time expired
      if (remainingMs <= 0) {
        stopLotTimer(roomId);
        await handleLotExpiry(io, roomId);
      }
    } catch (tickErr) {
      console.error(`[AuctionTimer] Error in timer tick for room ${roomId}:`, tickErr);
    }
  }, 1000);

  activeTimers.set(roomId, { interval, roomId });
  // The lot is live (new, resumed or restored): its votes are checked, and with them whether any
  // team can still bid on it (a player nobody can afford goes unsold at once).
  void lifecycleHooks.onLotChanged?.(io, roomId);
}

export type LotExpiryOutcome = 'closed' | 'already-closed' | 'not-expired' | 'failed' | 'no-lot';

/**
 * Handles an expired lot for the in-memory timer: closes it through the transactional
 * sale routine (with bounded transient retry), broadcasts the outcome, then advances
 * after the UI transition buffer. On failure nothing is closed and the room/admin is notified.
 */
export async function handleLotExpiry(
  io: SocketIOServer,
  roomId: string,
  deps: Partial<LotCloseDeps> = {}
): Promise<LotExpiryOutcome> {
  const d = { ...defaultLotCloseDeps, ...deps };
  // 1. Finalize the lot atomically (locked; only if the lot's own deadline really passed),
  //    retrying transient lock conflicts a bounded number of times.
  const lotId = (await prisma.auction.findUnique({ where: { roomId }, select: { currentLotId: true } }))
    ?.currentLotId;
  const attempt = await finalizeWithRetry(roomId, 'TIMER', deps);

  if (!attempt.ok) {
    // Nothing was written (the sale transaction rolled back). The lot stays IN_AUCTION and
    // recoverable: recovery polling retries after a cooldown (bounded), the admin can use
    // Next Lot and the teams can vote to stop the auction at any time.
    await reportLotCloseFailure(io, roomId, lotId ?? 'unknown', attempt, d.now());
    return 'failed';
  }
  clearLotCloseFailure(roomId);
  const finalizeResult = attempt.result;

  if (finalizeResult?.notExpired) {
    // A late anti-sniping bid extended the deadline while we waited for the lock.
    startLotTimer(io, roomId);
    return 'not-expired';
  }

  await announceLotClosed(io, roomId, finalizeResult);
  return !finalizeResult ? 'no-lot' : finalizeResult.alreadyClosed ? 'already-closed' : 'closed';
}

/**
 * Tells the room how a lot just closed (sold or unsold), then moves on to the next lot after
 * the UI transition buffer. Used when the timer runs out, and when a player is closed early (skip
 * votes, or no team could place the next bid).
 */
export async function announceLotClosed(io: SocketIOServer, roomId: string, finalizeResult: FinalizeLotResult | null) {
  // Only announce a sale/unsold outcome that THIS call produced (no duplicate events).
  if (finalizeResult && !finalizeResult.alreadyClosed) {
    if (finalizeResult.isSold) {
      io.to(`auction:${roomId}`).emit('auction:player-sold', {
        roomId,
        lotId: finalizeResult.lot.id,
        player: finalizeResult.player,
        teamId: finalizeResult.winningTeamId,
        teamName: finalizeResult.winningTeamName,
        price: finalizeResult.winningPrice,
        timestamp: new Date().toISOString(),
      });
    } else {
      io.to(`auction:${roomId}`).emit('auction:player-unsold', {
        roomId,
        lotId: finalizeResult.lot.id,
        player: finalizeResult.player,
        price: finalizeResult.lot.basePrice,
        timestamp: new Date().toISOString(),
      });
    }
    void lifecycleHooks.onLotClosed?.(io, roomId, finalizeResult);
  }

  // Send updated snapshot immediately so clients see SOLD/UNSOLD state
  const intermediateSnapshot = await getAuctionSnapshot(roomId);
  if (intermediateSnapshot) {
    io.to(`auction:${roomId}`).emit('auction:state', intermediateSnapshot);
  }

  // 2. Wait 3.5 seconds transition buffer for UI feedback before moving to next lot
  resultPauses.add(roomId);
  setTimeout(async () => {
    resultPauses.delete(roomId);
    try {
      const advanceResult = await advanceAuction(roomId);

      if (advanceResult.type === 'NEXT_LOT') {
        io.to(`auction:${roomId}`).emit('auction:lot-changed', {
          roomId,
          roundNumber: advanceResult.roundNumber,
          lot: sanitizeLot(advanceResult.lot),
        });
        // Start timer for next lot
        startLotTimer(io, roomId);
      } else if (advanceResult.type === 'NEXT_ROUND' || advanceResult.type === 'UNSOLD_ROUND') {
        io.to(`auction:${roomId}`).emit('auction:round-completed', {
          roomId,
          nextRoundNumber: advanceResult.roundNumber,
          isUnsoldRound: advanceResult.type === 'UNSOLD_ROUND',
        });
        io.to(`auction:${roomId}`).emit('auction:lot-changed', {
          roomId,
          roundNumber: advanceResult.roundNumber,
          lot: sanitizeLot(advanceResult.lot),
        });
        // Start timer for first lot of new round
        startLotTimer(io, roomId);
      } else if (advanceResult.type === 'AUCTION_COMPLETED') {
        io.to(`auction:${roomId}`).emit('auction:completed', {
          roomId,
          completedAt: new Date().toISOString(),
        });
        io.to(`auction:${roomId}`).to(`room:${roomId}`).emit('room:status-updated', {
          roomId,
          status: 'TRADING',
        });
        void lifecycleHooks.onAuctionCompleted?.(io, roomId);
      }

      // Broadcast final state
      const snapshot = await getAuctionSnapshot(roomId);
      if (snapshot) {
        io.to(`auction:${roomId}`).emit('auction:state', snapshot);
      }
    } catch (advErr) {
      // The admin paused the next lot during the transition buffer: nothing to do;
      // Resume restarts the timer.
      if (advErr instanceof AuctionPausedError) return;
      console.error(`[AuctionTimer] Error advancing auction for room ${roomId}:`, advErr);
    }
  }, 3500);
}

/**
 * Stops the timer for a room.
 */
export function stopLotTimer(roomId: string) {
  const existing = activeTimers.get(roomId);
  if (existing) {
    clearInterval(existing.interval);
    activeTimers.delete(roomId);
  }
}

/**
 * Robustly inspects an AUCTION_ACTIVE room and recovers its auction state if stuck,
 * expired, or restarting after server reboot / participant reconnect.
 */
export async function recoverAndSyncAuction(
  ioInput: SocketIOServer | null,
  roomId: string,
  deps: Partial<LotCloseDeps> = {}
) {
  const d = { ...defaultLotCloseDeps, ...deps };
  try {
    const io = ioInput || getSocketServer();
    const room = await prisma.room.findUnique({
      where: { id: roomId },
      include: { auction: true },
    });

    if (!room || room.status !== RoomStatus.AUCTION_ACTIVE || !room.auction) {
      return;
    }

    const auction = room.auction;
    if (
      auction.isPaused ||
      auction.status === AuctionStatus.AUCTION_PAUSED ||
      auction.status === AuctionStatus.AUCTION_COMPLETED
    ) {
      return;
    }

    const now = new Date();

    // Case 1: LOT_ACTIVE with future timer -> Resume timer if not active in memory
    if (auction.status === AuctionStatus.LOT_ACTIVE) {
      if (auction.timerEndsAt && auction.timerEndsAt.getTime() > now.getTime()) {
        if (io && !activeTimers.has(roomId)) {
          console.log(`[AuctionRecovery] Resuming active countdown for room ${room.code} (${roomId})`);
          startLotTimer(io, roomId);
        }
        return;
      }

      // Expired while offline or timer died -> finalize current lot.
      // Bounded: after a failed close, polling only retries after a cooldown and at most
      // LOT_CLOSE_RETRY_POLICY.maxAutomaticCycles times per lot; then the admin must act.
      const lotId = auction.currentLotId ?? 'unknown';
      if (!shouldAttemptAutomaticClose(roomId, lotId, d.now())) {
        return;
      }
      console.log(`[AuctionRecovery] Expired lot detected for room ${room.code} (${roomId}); finalizing lot.`);
      const attempt = await finalizeWithRetry(roomId, 'RECOVERY', deps);
      if (!attempt.ok) {
        await reportLotCloseFailure(io, roomId, lotId, attempt, d.now());
        return;
      }
      clearLotCloseFailure(roomId);
      const finalizeResult = attempt.result;
      if (finalizeResult?.notExpired) {
        // Deadline was extended concurrently; the lot is still live.
        if (io && !activeTimers.has(roomId)) startLotTimer(io, roomId);
        return;
      }
      if (finalizeResult && !finalizeResult.alreadyClosed && io) {
        if (finalizeResult.isSold) {
          io.to(`auction:${roomId}`).emit('auction:player-sold', {
            roomId,
            lotId: finalizeResult.lot.id,
            player: finalizeResult.player,
            teamId: finalizeResult.winningTeamId,
            teamName: finalizeResult.winningTeamName,
            price: finalizeResult.winningPrice,
            timestamp: new Date().toISOString(),
          });
        } else {
          io.to(`auction:${roomId}`).emit('auction:player-unsold', {
            roomId,
            lotId: finalizeResult.lot.id,
            player: finalizeResult.player,
            price: finalizeResult.lot.basePrice,
            timestamp: new Date().toISOString(),
          });
        }
      }
    }

    // A closed lot's result is on screen; announceLotClosed moves on when its pause ends.
    if (resultPauses.has(roomId)) return;

    // Case 2: LOT_SOLD, LOT_UNSOLD, READY, ROUND_ACTIVE, or just finalized above -> advance to next lot
    const currentAuction = await prisma.auction.findUnique({ where: { roomId } });
    if (!currentAuction) return;

    if (
      currentAuction.status === AuctionStatus.LOT_SOLD ||
      currentAuction.status === AuctionStatus.LOT_UNSOLD ||
      currentAuction.status === AuctionStatus.READY ||
      currentAuction.status === AuctionStatus.ROUND_ACTIVE ||
      currentAuction.status === AuctionStatus.ROUND_COMPLETED
    ) {
      console.log(`[AuctionRecovery] Advancing stalled auction in state ${currentAuction.status} for room ${room.code}`);
      const advanceResult = await advanceAuction(roomId);

      if (io) {
        if (advanceResult.type === 'NEXT_LOT') {
          io.to(`auction:${roomId}`).emit('auction:lot-changed', {
            roomId,
            roundNumber: advanceResult.roundNumber,
            lot: sanitizeLot(advanceResult.lot),
          });
          startLotTimer(io, roomId);
        } else if (advanceResult.type === 'NEXT_ROUND' || advanceResult.type === 'UNSOLD_ROUND') {
          io.to(`auction:${roomId}`).emit('auction:round-completed', {
            roomId,
            nextRoundNumber: advanceResult.roundNumber,
            isUnsoldRound: advanceResult.type === 'UNSOLD_ROUND',
          });
          io.to(`auction:${roomId}`).emit('auction:lot-changed', {
            roomId,
            roundNumber: advanceResult.roundNumber,
            lot: sanitizeLot(advanceResult.lot),
          });
          startLotTimer(io, roomId);
        } else if (advanceResult.type === 'AUCTION_COMPLETED') {
          io.to(`auction:${roomId}`).emit('auction:completed', {
            roomId,
            completedAt: new Date().toISOString(),
          });
          io.to(`auction:${roomId}`).to(`room:${roomId}`).emit('room:status-updated', {
            roomId,
            status: 'TRADING',
          });
          void lifecycleHooks.onAuctionCompleted?.(io, roomId);
        }

        const snapshot = await getAuctionSnapshot(roomId);
        if (snapshot) {
          io.to(`auction:${roomId}`).emit('auction:state', snapshot);
        }
      }
    }
  } catch (err) {
    console.error(`[AuctionRecovery] Error recovering auction for room ${roomId}:`, err);
  }
}

/**
 * Recovers running auctions on server boot or restart.
 */
export async function restoreActiveAuctions(ioInput?: SocketIOServer | null) {
  try {
    const io = ioInput || getSocketServer();
    const activeRooms = await prisma.room.findMany({
      where: { status: RoomStatus.AUCTION_ACTIVE },
      select: { id: true, code: true },
    });

    for (const room of activeRooms) {
      console.log(`[AuctionRecovery] Checking active auction room ${room.code} (${room.id}) on boot...`);
      await recoverAndSyncAuction(io, room.id);
    }
  } catch (err) {
    console.error('[AuctionRecovery] Error restoring active auctions:', err);
  }
}
