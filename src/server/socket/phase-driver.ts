import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { RoomStatus, TournamentStatus } from '@prisma/client';
import { advanceRoomPhase, getRoomPhase, RoomPhase, RoomPhaseState } from '@/modules/rooms/room-phase.service';
import { closeTradingWindowEarly, getTradingWindowSnapshot } from '@/modules/trading/trading-window.service';
import { getTournamentSnapshot } from '@/modules/tournament/tournament-lifecycle.service';
import { simulateNextScheduledMatch } from '@/modules/simulation/match-simulator.service';
import { getAuctionSnapshot, startAuction } from '@/modules/auction/auction-state.service';
import type { TournamentSnapshot } from '@/modules/tournament/types';
import { startLotTimer } from './auction-timer';

/**
 * Drives automatic room phases: makes due transitions, tells every client (`room:phase`),
 * arms the timer for the next deadline, and plays the tournament one match at a time.
 * Work for a room runs one task at a time; transitions themselves are idempotent in the
 * database, so a timer, a restart and a request racing each other cannot double-fire.
 */

/** Pause between automatically simulated matches, and before the winner (tests shorten it). */
export const phaseTimings = { simulationIntervalMs: 4000 };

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
    // would let frequent requests hold the tournament back).
    if (!timers.has(roomId)) {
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
      const result = await startAuction(roomId, room.adminId);
      if (io && !result.alreadyStarted) {
        startLotTimer(io, roomId);
        const target = io.to(`auction:${roomId}`).to(`room:${roomId}`);
        target.emit('auction:started', { roomId, roomCode: room.code, startedAt: new Date().toISOString() });
        target.emit('room:status-updated', { roomId, roomCode: room.code, status: RoomStatus.AUCTION_ACTIVE });
        const snapshot = await getAuctionSnapshot(roomId);
        if (snapshot) target.emit('auction:state', snapshot);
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
      const { state, entered } = await advanceRoomPhase(roomId);
      // The squad-submission deadline timer must not stand in for the first match step.
      if (entered.includes('SIMULATION')) stopRoomPhaseTimer(roomId);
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
 * Plays the next match of the room's tournament (play order: round, then match) and streams
 * its result and the updated table to everyone in the tournament channel; the next match
 * follows one interval later. A match gets its result only when it is played, so nobody,
 * refreshing or not, can see a result early. After the last match the winner is announced
 * one interval later, then DONE.
 */
export function stepSimulation(io: SocketIOServer | null, roomId: string): Promise<{ simulated: boolean; completed: boolean }> {
  return serialized(roomId, async () => {
    try {
      const res = await simulateNextScheduledMatch(roomId);
      if (io && res.tournamentId && res.match) {
        const snapshot = beforeWinnerReveal(await getTournamentSnapshot(roomId));
        const channel = io.to(`room:${roomId}:tournament`);
        channel.emit('tournament:match-simulated', { match: res.match, snapshot });
        channel.emit('tournament:updated', snapshot);
      }
      stopRoomPhaseTimer(roomId);
      if (res.match) {
        // The next match, or after the last one the winner, one interval later.
        const next = res.completed ? () => void revealWinner(io, roomId) : () => void stepSimulation(io, roomId);
        setRoomTimer(roomId, next, phaseTimings.simulationIntervalMs);
      } else if (res.completed) {
        // Finished by another path in the meantime: announce it now.
        void revealWinner(io, roomId);
      }
      return { simulated: Boolean(res.match), completed: res.completed };
    } catch (err) {
      // A failed step must not end the tournament: try again one interval later.
      console.error(`[RoomPhase] Simulation step failed for room ${roomId}; retrying:`, err);
      setRoomTimer(roomId, () => void stepSimulation(io, roomId), phaseTimings.simulationIntervalMs);
      return { simulated: false, completed: false };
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
