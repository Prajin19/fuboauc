import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { RoomStatus, TournamentStatus } from '@prisma/client';
import { advanceRoomPhase, getRoomPhase, RoomPhase, RoomPhaseState } from '@/modules/rooms/room-phase.service';
import { closeTradingWindowEarly, getTradingWindowSnapshot } from '@/modules/trading/trading-window.service';
import { getTournamentSnapshot } from '@/modules/tournament/tournament-lifecycle.service';
import {
  PreparedMatch,
  prepareNextScheduledMatch,
  saveMatchResult,
} from '@/modules/simulation/match-simulator.service';
import { replayDurationMs } from '@/modules/simulation/replay-playback';
import { clearLiveMatch, getLiveMatch, setLiveMatch } from '@/modules/tournament/live-match.store';
import { TournamentError } from '@/modules/tournament/readiness.service';
import { getAuctionSnapshot, setOpeningLotDeadline, startAuction } from '@/modules/auction/auction-state.service';
import { clearLotOpening, holdLot, openLotAt } from '@/modules/auction/lot-opening.store';
import type { TournamentSnapshot } from '@/modules/tournament/types';
import { startLotTimer } from './auction-timer';
import { arrivalBarrierEnabled, arrivalBarrierPending, arrivalTimings, connectedTeamIds, openArrivalBarrier } from './arrival-barrier';

/**
 * Drives automatic room phases: makes due transitions, tells every client (`room:phase`),
 * arms the timer for the next deadline, and plays the tournament one match at a time.
 * Work for a room runs one task at a time; transitions themselves are idempotent in the
 * database, so a timer, a restart and a request racing each other cannot double-fire.
 */

/**
 * simulationIntervalMs: pause after a match's full time before the next kick-off, and before the
 * winner. replayScale: how much of a match's replay time (about 40 s) passes before its result
 * is saved; tests set 0.
 */
export const phaseTimings = { simulationIntervalMs: 4000, replayScale: 1 };

const g = globalThis as unknown as {
  __phaseTimers?: Map<string, NodeJS.Timeout>;
  __phaseQueues?: Map<string, Promise<unknown>>;
  __phaseLastSent?: Map<string, string>;
};
const timers = (g.__phaseTimers ??= new Map<string, NodeJS.Timeout>());
const queues = (g.__phaseQueues ??= new Map<string, Promise<unknown>>());
/** The phase (and deadline) last sent to each room's clients. */
const lastSent = (g.__phaseLastSent ??= new Map<string, string>());

function phaseKey(state: RoomPhaseState) {
  return `${state.phase}|${state.phaseEndsAt ?? ''}`;
}

/** Runs `task` after every earlier task for the same room. */
function serialized<T>(roomId: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(roomId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  queues.set(
    roomId,
    run.catch(() => undefined)
  );
  return run;
}

/** Every channel a page of this room listens on (lobby, auction, trading, tournament). */
function phaseTarget(io: SocketIOServer, roomId: string) {
  return io.to(`room:${roomId}`).to(`auction:${roomId}`).to(`room_trading:${roomId}`).to(`room:${roomId}:tournament`);
}

export function broadcastPhase(io: SocketIOServer, state: RoomPhaseState) {
  lastSent.set(state.roomId, phaseKey(state));
  phaseTarget(io, state.roomId).emit('room:phase', state);
}

export function stopRoomPhaseTimer(roomId: string) {
  const t = timers.get(roomId);
  if (t) clearTimeout(t);
  timers.delete(roomId);
}

/** Arms the room's one timer. A timer that has fired no longer counts as scheduled. */
function setRoomTimer(roomId: string, run: () => void, delayMs: number) {
  const t = setTimeout(() => {
    if (timers.get(roomId) === t) timers.delete(roomId);
    run();
  }, delayMs);
  timers.set(roomId, t);
}

function arm(io: SocketIOServer | null, roomId: string, state: RoomPhaseState) {
  if (state.phase === 'SIMULATION') {
    // Start the match loop unless a step is already scheduled (re-arming it on every call
    // would let frequent requests hold the tournament back) or the room is still waiting for
    // its managers to arrive (the first kick-off follows the barrier).
    if (!timers.has(roomId) && !arrivalBarrierPending(roomId, 'SIMULATION')) {
      setRoomTimer(roomId, () => void stepSimulation(io, roomId), phaseTimings.simulationIntervalMs);
    }
    return;
  }
  stopRoomPhaseTimer(roomId);
  if (state.phaseEndsAt) {
    const delay = Math.max(0, Date.parse(state.phaseEndsAt) - Date.now()) + 50;
    // The lobby's deadline is the auction start countdown; every other one ends its phase.
    const run = state.phase === 'LOBBY' ? () => void startAuctionNow(io, roomId) : () => void driveRoomPhase(io, roomId);
    setRoomTimer(roomId, run, delay);
  }
}

/**
 * LOBBY -> AUCTION, once: every franchise is ready, or the start countdown has run out.
 * Does what the admin's Start Auction used to: first lot, lot timer and the broadcasts.
 * Resolves to whether the auction is running now.
 */
export async function startAuctionNow(io: SocketIOServer | null, roomId: string): Promise<boolean> {
  const started = await serialized(roomId, async () => {
    try {
      const room = await prisma.room.findUnique({ where: { id: roomId }, select: { adminId: true, code: true, status: true } });
      if (room?.status !== RoomStatus.AUCTION_READY) return false;
      // startAuction serializes on the Room row and starts only from READY: it fires once.
      // Everyone is moved to the auction screen; the first player goes on the block but bidding
      // on him opens only once the room's managers have arrived there (at most the barrier's
      // wait), at one start time for all (openHeldLot).
      const barrier = io !== null && arrivalBarrierEnabled();
      const result = await startAuction(roomId, room.adminId, {
        holdMs: barrier ? arrivalTimings.maxWaitMs + arrivalTimings.leadMs : 0,
      });
      if (io && !result.alreadyStarted) {
        const lotId: string | undefined = result.currentLot?.id ?? result.lot?.id;
        if (barrier && lotId) holdLot(roomId, lotId);
        startLotTimer(io, roomId);
        const target = io.to(`auction:${roomId}`).to(`room:${roomId}`);
        target.emit('auction:started', {
          roomId,
          roomCode: room.code,
          startedAt: new Date().toISOString(),
          serverNow: new Date().toISOString(),
        });
        target.emit('room:status-updated', { roomId, roomCode: room.code, status: RoomStatus.AUCTION_ACTIVE });
        const snapshot = await getAuctionSnapshot(roomId);
        if (snapshot) target.emit('auction:state', snapshot);
        if (barrier && lotId) openArrivalBarrier(io, roomId, 'AUCTION', () => void openHeldLot(io, roomId, lotId));
      }
      return true;
    } catch (err: any) {
      // Not retried on its own: the admin can return to registration, fix it, and mark the
      // auction ready again (a new countdown).
      console.error(`[RoomPhase] Could not start the auction for room ${roomId}:`, err);
      io?.to(`auction:${roomId}`).to(`room:${roomId}`).emit('auction:error', {
        message: `The auction could not start: ${err?.message ?? 'unknown error'}`,
      });
      return false;
    }
  });
  // The new phase reaches every page, and the start countdown is cleared.
  if (started) await driveRoomPhase(io, roomId);
  return started;
}

/**
 * The room's managers have arrived on the auction screen (or the wait is over): bidding on the
 * first player opens at one `startsAt`, a moment from now, and his countdown runs from there on
 * the server's clock. Everyone gets the same `startsAt` and deadline (`auction:starts-at`).
 */
function openHeldLot(io: SocketIOServer, roomId: string, lotId: string): Promise<void> {
  return serialized(roomId, async () => {
    try {
      const startsAt = new Date(Date.now() + arrivalTimings.leadMs);
      const timerEndsAt = await setOpeningLotDeadline(roomId, lotId, startsAt);
      if (!timerEndsAt) {
        // The lot moved on (closed, paused) in the meantime: nothing is held any more.
        clearLotOpening(roomId);
        return;
      }
      openLotAt(roomId, lotId, startsAt.getTime());
      io.to(`auction:${roomId}`).to(`room:${roomId}`).emit('auction:starts-at', {
        roomId,
        lotId,
        startsAt: startsAt.toISOString(),
        timerEndsAt: timerEndsAt.toISOString(),
        serverNow: new Date().toISOString(),
      });
      const snapshot = await getAuctionSnapshot(roomId);
      if (snapshot) io.to(`auction:${roomId}`).emit('auction:state', snapshot);
      // From the start the lot is live like any other: its votes are checked and the AI teams of
      // a practice auction start thinking about him (the lot timer restarts with its hooks).
      setTimeout(() => startLotTimer(io, roomId), Math.max(0, startsAt.getTime() - Date.now()));
    } catch (err) {
      console.error(`[RoomPhase] Could not open the first lot for room ${roomId}:`, err);
      clearLotOpening(roomId);
    }
  });
}

/**
 * TRADING -> SQUAD_SUBMISSION before the trading timer runs out, once: every team online voted
 * to skip the rest of trading. Closes the window as its timer would (pending offers expire),
 * tells every page, and arms the squad-submission deadline. Resolves to whether this call ended it.
 */
export async function endTradingNow(io: SocketIOServer | null, roomId: string): Promise<boolean> {
  const ended = await serialized(roomId, async () => {
    try {
      if ((await getRoomPhase(roomId)).phase !== 'TRADING') return false;
      if (!(await closeTradingWindowEarly(roomId))) return false;
      if (io) await announce(io, roomId, await getRoomPhase(roomId), ['SQUAD_SUBMISSION']);
      return true;
    } catch (err) {
      console.error(`[RoomPhase] Could not end trading early for room ${roomId}:`, err);
      return false;
    }
  });
  // Arms the squad-submission deadline in place of the trading timer.
  if (ended) await driveRoomPhase(io, roomId);
  return ended;
}

async function announce(io: SocketIOServer, roomId: string, state: RoomPhaseState, entered: RoomPhase[]) {
  if (entered.includes('TRADING') || entered.includes('SQUAD_SUBMISSION')) {
    io.to(`room_trading:${roomId}`).emit('trade:window-updated', await getTradingWindowSnapshot(roomId));
  }
  if (entered.includes('SIMULATION')) {
    io.to(`room:${roomId}:tournament`).emit('tournament:updated', await getTournamentSnapshot(roomId));
  }
  const room = await prisma.room.findUnique({ where: { id: roomId }, select: { status: true } });
  if (room) phaseTarget(io, roomId).emit('room:status-updated', { roomId, status: room.status });
  broadcastPhase(io, state);
}

/**
 * Makes any transition that is due for the room, tells clients, and arms the next timer
 * (or the next simulation step). Safe to call at any time from anywhere.
 */
export function driveRoomPhase(io: SocketIOServer | null, roomId: string): Promise<RoomPhaseState | null> {
  return serialized(roomId, async () => {
    try {
      // Squad submission also ends once every manager online has locked an eleven.
      const { state, entered } = await advanceRoomPhase(roomId, {
        connectedTeams: io ? () => connectedTeamIds(io, roomId) : undefined,
      });
      // The squad-submission deadline timer must not stand in for the first match step. The
      // first kick-off waits for the managers to arrive on the tournament screen (opened before
      // the phase is announced, so no arrival is missed).
      if (entered.includes('SIMULATION')) {
        stopRoomPhaseTimer(roomId);
        if (io && arrivalBarrierEnabled()) {
          openArrivalBarrier(io, roomId, 'SIMULATION', () => {
            stopRoomPhaseTimer(roomId);
            void stepSimulation(io, roomId);
          });
        }
      }
      if (io && entered.length > 0) await announce(io, roomId, state, entered);
      // Changes made elsewhere (the admin marking the auction ready, for example) reach the
      // clients too.
      else if (io && lastSent.get(roomId) !== phaseKey(state)) broadcastPhase(io, state);
      arm(io, roomId, state);
      return state;
    } catch (err) {
      console.error(`[RoomPhase] Could not advance room ${roomId}:`, err);
      return null;
    }
  });
}

/** The tournament as it stands before its winner is announced: no champion yet. */
function beforeWinnerReveal(snapshot: TournamentSnapshot): TournamentSnapshot {
  if (snapshot.status !== TournamentStatus.COMPLETED) return snapshot;
  return {
    ...snapshot,
    status: TournamentStatus.IN_PROGRESS,
    championTeamId: null,
    championTeamName: null,
    championTeamBadge: null,
  };
}

/**
 * Kicks off the next match of the room's tournament (play order: round, then match): its result
 * is worked out and its replay sent to everyone in the tournament channel, who watch it together.
 * The result is saved, and the table updated, only when the replay has run (finishLiveMatch); the
 * next match kicks off one interval later. So nobody, refreshing or not, sees a result before the
 * match has been shown. After the last match the winner is announced one interval later, then DONE.
 */
export function stepSimulation(io: SocketIOServer | null, roomId: string): Promise<{ kickedOff: boolean; completed: boolean }> {
  return serialized(roomId, async () => {
    try {
      const res = await prepareNextScheduledMatch(roomId);
      stopRoomPhaseTimer(roomId);
      if (res.prepared) {
        const { match, result } = res.prepared;
        const live = setLiveMatch(
          roomId,
          {
            matchId: match.id,
            roundNumber: match.roundNumber,
            matchOrder: match.matchOrder,
            stage: match.stage,
            homeTeamId: match.homeTeamId,
            homeTeamName: match.homeTeamName,
            awayTeamId: match.awayTeamId,
            awayTeamName: match.awayTeamName,
          },
          result.replay
        );
        io?.to(`room:${roomId}:tournament`).emit('tournament:match-started', { live });
        const prepared = res.prepared;
        const waitMs = Math.round(replayDurationMs(result.replay) * phaseTimings.replayScale);
        setRoomTimer(roomId, () => void finishLiveMatch(io, roomId, prepared), waitMs);
        return { kickedOff: true, completed: false };
      }
      // Finished by another path in the meantime: announce it now.
      if (res.completed) void revealWinner(io, roomId);
      return { kickedOff: false, completed: res.completed };
    } catch (err) {
      // A failed step must not end the tournament: try again one interval later.
      console.error(`[RoomPhase] Simulation step failed for room ${roomId}; retrying:`, err);
      setRoomTimer(roomId, () => void stepSimulation(io, roomId), phaseTimings.simulationIntervalMs);
      return { kickedOff: false, completed: false };
    }
  });
}

/**
 * Full time of the live match: saves its result, streams it with the updated table, and arms the
 * next kick-off (or the winner) one interval later. A full time for a match that is no longer
 * live does nothing: a second step during the match (a timer and a request racing) kicks it off
 * again, and the first full time has then already saved and sent it.
 */
function finishLiveMatch(io: SocketIOServer | null, roomId: string, prepared: PreparedMatch): Promise<void> {
  return serialized(roomId, async () => {
    if (getLiveMatch(roomId)?.matchId !== prepared.match.id) return;
    try {
      try {
        await saveMatchResult(prepared);
      } catch (err) {
        // Saved by another path in the meantime: nothing more to save.
        if (!(err instanceof TournamentError && /already been simulated/.test(err.message))) throw err;
      }
      clearLiveMatch(roomId, prepared.match.id);
      const full = await getTournamentSnapshot(roomId);
      const snapshot = beforeWinnerReveal(full);
      if (io) {
        const channel = io.to(`room:${roomId}:tournament`);
        // Public match details (the snapshot's), never the database row with its players.
        const match = snapshot.matches.find((m) => m.id === prepared.match.id) ?? null;
        channel.emit('tournament:match-simulated', { match, snapshot });
        channel.emit('tournament:updated', snapshot);
      }
      stopRoomPhaseTimer(roomId);
      const next = full.status === TournamentStatus.COMPLETED ? () => void revealWinner(io, roomId) : () => void stepSimulation(io, roomId);
      setRoomTimer(roomId, next, phaseTimings.simulationIntervalMs);
    } catch (err) {
      // Kicked off again one interval later (same seed, same match).
      console.error(`[RoomPhase] Could not finish the live match for room ${roomId}; retrying:`, err);
      clearLiveMatch(roomId, prepared.match.id);
      setRoomTimer(roomId, () => void stepSimulation(io, roomId), phaseTimings.simulationIntervalMs);
    }
  });
}

/** Announces the tournament winner (after the last match has been shown), then DONE. */
function revealWinner(io: SocketIOServer | null, roomId: string): Promise<void> {
  return serialized(roomId, async () => {
    stopRoomPhaseTimer(roomId);
    if (!io) return;
    try {
      const snapshot = await getTournamentSnapshot(roomId);
      const channel = io.to(`room:${roomId}:tournament`);
      channel.emit('tournament:updated', snapshot);
      channel.emit('tournament:completed', snapshot);
      await announce(io, roomId, await getRoomPhase(roomId), ['DONE']);
    } catch (err) {
      console.error(`[RoomPhase] Could not announce the winner for room ${roomId}:`, err);
    }
  });
}

/**
 * Resumes the room's tournament when its match loop is not running (after a restart whose
 * start-up pass failed, for example): the next unplayed match follows one interval later.
 * Runs whenever the tournament page or its state is requested. Does nothing outside SIMULATION
 * or while a step is scheduled; concurrent calls queue on the room and the later ones find
 * the step already scheduled, so a room never runs twice. Only scheduled matches are played.
 */
export async function resumeTournament(io: SocketIOServer | null, roomId: string): Promise<void> {
  if (timers.has(roomId)) return;
  try {
    if ((await getRoomPhase(roomId)).phase === 'SIMULATION') await driveRoomPhase(io, roomId);
  } catch (err) {
    console.error(`[RoomPhase] Could not resume the tournament of room ${roomId}:`, err);
  }
}

/** On server start: re-arm timers (the auction start countdown included) and resume tournaments. */
export async function restoreRoomPhases(io: SocketIOServer | null) {
  try {
    const rooms = await prisma.room.findMany({
      where: { status: { in: [RoomStatus.AUCTION_READY, RoomStatus.TRADING, RoomStatus.TOURNAMENT] } },
      select: { id: true },
    });
    for (const room of rooms) await driveRoomPhase(io, room.id);
  } catch (err) {
    console.error('[RoomPhase] Could not restore room phases:', err);
  }
}
