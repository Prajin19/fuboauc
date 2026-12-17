import { prisma } from '@/lib/prisma';
import { AuctionEventType, Formation, LineupStatus, RoomStatus, TradingWindowStatus } from '@prisma/client';
import { closeTradingWindowForPhase, openTradingWindowForPhase } from '../trading/trading-window.service';
import { generateLineupSuggestion } from '../lineup/lineup-suggestion.service';
import { lockEleven, LineupError } from '../lineup/lineup.service';
import { initializeTournament } from '../tournament/tournament-lifecycle.service';
import { isTeamReadyForTournament } from '../tournament/readiness.service';

/**
 * Server-driven room phases, for every room. The phase is not stored separately: it follows
 * from data the room already keeps (room status, trading window, auction completion), so it
 * survives restarts and every client sees the same thing. Phases only move forward.
 *
 *   LOBBY            -> registration; the auction starts as soon as every franchise (two or
 *                       more) is ready, or AUCTION_START_SECONDS after the room was marked
 *                       ready (by the admin, or on its own when every franchise slot filled)
 *   AUCTION          -> ends on full squads or a unanimous "Stop Auction" vote
 *   TRADING          -> opens automatically after the auction; ends when its timer runs out,
 *                       or earlier when every team online votes to skip the rest of it
 *   SQUAD_SUBMISSION -> teams lock their final eleven; ends when all have, or every team with a
 *                       manager online has (the others get their best eleven locked), or on
 *                       its timer (fewer than two teams able to field a legal eleven: DONE,
 *                       no tournament)
 *   SIMULATION       -> the tournament is played automatically, one match at a time
 *   DONE
 */
export type RoomPhase = 'LOBBY' | 'AUCTION' | 'TRADING' | 'SQUAD_SUBMISSION' | 'SIMULATION' | 'DONE';

/** Minutes teams get to submit their final team once trading has closed. */
export const SQUAD_SUBMISSION_MINUTES = 10;

/** Seconds from the room being marked ready until the auction starts on its own. */
export const AUCTION_START_SECONDS = 60;

export interface RoomPhaseState {
  roomId: string;
  phase: RoomPhase;
  /** When the phase ends on its own (null: it ends on an event instead). */
  phaseEndsAt: string | null;
  serverNow: string;
}

interface PhaseContext {
  state: RoomPhaseState;
  /** A practice auction against AI teams: it finishes with its auction. */
  isDemo: boolean;
  auctionCompletedAt: Date | null;
  tradingWindow: { status: TradingWindowStatus; closesAt: Date | null } | null;
}

async function readPhase(roomId: string): Promise<PhaseContext> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    select: { id: true, status: true, tradingWindow: true, isDemo: true },
  });
  if (!room) throw new Error('Room not found');
  const now = new Date();
  const state = (phase: RoomPhase, phaseEndsAt: Date | null = null): RoomPhaseState => ({
    roomId,
    phase,
    phaseEndsAt: phaseEndsAt ? phaseEndsAt.toISOString() : null,
    serverNow: now.toISOString(),
  });
  const window = room.tradingWindow;
  const ctx = (s: RoomPhaseState, completedAt: Date | null = null): PhaseContext => ({
    state: s,
    isDemo: room.isDemo,
    auctionCompletedAt: completedAt,
    tradingWindow: window ? { status: window.status, closesAt: window.closesAt } : null,
  });

  switch (room.status) {
    case RoomStatus.WAITING:
    case RoomStatus.REGISTRATION_CLOSED:
      return ctx(state('LOBBY'));
    case RoomStatus.AUCTION_READY: {
      // The start countdown runs from when the room was marked ready.
      const readyAt = await auctionReadyAt(roomId);
      return ctx(state('LOBBY', readyAt ? new Date(readyAt.getTime() + AUCTION_START_SECONDS * 1000) : null));
    }
    case RoomStatus.AUCTION_ACTIVE:
      return ctx(state('AUCTION'));
    case RoomStatus.TOURNAMENT:
      return ctx(state('SIMULATION'));
    case RoomStatus.COMPLETED:
      return ctx(state('DONE'));
    case RoomStatus.TRADING:
    default: {
      const completedAt = await auctionCompletedAt(roomId);
      // Trading belongs to the auction that ended last only if its window opened after that.
      const current = !completedAt || Boolean(window?.openedAt && window.openedAt >= completedAt);
      if (window && current && (window.status === TradingWindowStatus.OPEN || window.status === TradingWindowStatus.PAUSED)) {
        const endsAt = window.status === TradingWindowStatus.OPEN ? window.closesAt : null;
        return ctx(state('TRADING', endsAt), completedAt);
      }
      if (window && current && window.status === TradingWindowStatus.CLOSED) {
        const endsAt = window.closesAt ? new Date(window.closesAt.getTime() + SQUAD_SUBMISSION_MINUTES * 60 * 1000) : null;
        return ctx(state('SQUAD_SUBMISSION', endsAt), completedAt);
      }
      // The auction has just finished and trading is about to open.
      return ctx(state('TRADING'), completedAt);
    }
  }
}

/** When the room's auction ended (its latest completion), or null if that is not recorded. */
async function auctionCompletedAt(roomId: string): Promise<Date | null> {
  const event = await prisma.auctionEvent.findFirst({
    where: { roomId, type: AuctionEventType.AUCTION_COMPLETED },
    orderBy: { timestamp: 'desc' },
  });
  return event?.timestamp ?? null;
}

/** When the room was last marked ready for the auction (its AUCTION_INITIALIZED event). */
async function auctionReadyAt(roomId: string): Promise<Date | null> {
  const event = await prisma.auctionEvent.findFirst({
    where: { roomId, type: AuctionEventType.AUCTION_INITIALIZED },
    orderBy: { timestamp: 'desc' },
  });
  return event?.timestamp ?? null;
}

export async function getRoomPhase(roomId: string): Promise<RoomPhaseState> {
  return (await readPhase(roomId)).state;
}

async function allTeamsLocked(roomId: string): Promise<boolean> {
  const teams = await prisma.team.findMany({ where: { roomId }, include: { finalLineup: true } });
  return teams.length > 0 && teams.every(isTeamReadyForTournament);
}

/** Every team with a manager online (at least one) has locked its eleven. */
async function connectedTeamsLocked(roomId: string, connected: Set<string>): Promise<boolean> {
  if (connected.size === 0) return false;
  const teams = await prisma.team.findMany({ where: { roomId, id: { in: Array.from(connected) } }, include: { finalLineup: true } });
  return teams.length > 0 && teams.every(isTeamReadyForTournament);
}

/**
 * When squad submission ends, every team without a locked eleven gets the strongest one its
 * squad can field (the exact best-eleven pick, in its strongest playable formation), locked.
 * A saved but unlocked draft is not used. A squad that cannot field any legal eleven gets
 * none and sits the tournament out.
 */
async function autoLockMissingElevens(roomId: string): Promise<void> {
  const teams = await prisma.team.findMany({ where: { roomId }, include: { finalLineup: true } });
  for (const team of teams) {
    if (team.finalLineup?.status === LineupStatus.LOCKED) continue;
    const probe = await generateLineupSuggestion(team.id, Formation.F_433);
    const formation = probe.playableFormations[0];
    if (!formation) continue;
    const best = formation === probe.formation ? probe : await generateLineupSuggestion(team.id, formation);
    try {
      await lockEleven({ userId: null, teamId: team.id, formation, assignments: best.assignments });
    } catch (err) {
      // The captain locked at the same moment: that eleven stands.
      if (!(err instanceof LineupError && /already locked/.test(err.message))) throw err;
    }
  }
}

/**
 * Squad submission is over: the tournament starts with the locked elevens (teams without a
 * legal eleven sit it out). With fewer than two teams able to play there is no tournament and
 * the room finishes instead (once). Returns the phase entered, or null if another call got there.
 */
async function endSquadSubmission(roomId: string, lockMissing: boolean): Promise<RoomPhase | null> {
  const room = await prisma.room.findUniqueOrThrow({ where: { id: roomId }, select: { adminId: true } });
  if (lockMissing) await autoLockMissingElevens(roomId);
  const teams = await prisma.team.findMany({ where: { roomId }, include: { finalLineup: true } });
  if (teams.filter(isTeamReadyForTournament).length < 2) {
    const finished = await prisma.room.updateMany({
      where: { id: roomId, status: RoomStatus.TRADING },
      data: { status: RoomStatus.COMPLETED },
    });
    if (finished.count === 0) return null;
    console.warn(`[RoomPhase] Room ${roomId}: fewer than two teams can field a legal eleven; finished without a tournament.`);
    return 'DONE';
  }
  await initializeTournament(room.adminId, roomId, { skipTeamsWithoutLineup: true });
  return 'SIMULATION';
}

/**
 * Makes every transition that is due now (idempotent: a transition only happens in the
 * state it starts from, so repeated or concurrent calls cannot fire one twice) and returns
 * the resulting phase plus the phases entered on the way. The tournament itself is played
 * by the caller (one match at a time, see simulateNextScheduledMatch).
 */
export async function advanceRoomPhase(
  roomId: string,
  opts: {
    /** Teams with a manager online now (the socket server knows): squad submission ends once they have all locked. */
    connectedTeams?: () => Promise<Set<string>>;
  } = {}
): Promise<{ state: RoomPhaseState; entered: RoomPhase[] }> {
  const entered: RoomPhase[] = [];
  for (let step = 0; step < 4; step++) {
    const ctx = await readPhase(roomId);
    const { state } = ctx;
    const now = Date.now();

    if (state.phase === 'TRADING') {
      // A practice auction against AI teams has no trading or tournament: AUCTION -> DONE (once).
      if (ctx.isDemo) {
        const finished = await prisma.room.updateMany({
          where: { id: roomId, status: RoomStatus.TRADING, isDemo: true },
          data: { status: RoomStatus.COMPLETED },
        });
        if (finished.count > 0) entered.push('DONE');
        continue;
      }
      // AUCTION -> TRADING: open the window for this auction's trading (once).
      if (ctx.auctionCompletedAt && (await openTradingWindowForPhase(roomId, ctx.auctionCompletedAt))) {
        entered.push('TRADING');
        continue;
      }
      // TRADING -> SQUAD_SUBMISSION: the trading timer has run out.
      const w = ctx.tradingWindow;
      if (w?.status === TradingWindowStatus.OPEN && w.closesAt && w.closesAt.getTime() <= now) {
        await closeTradingWindowForPhase(roomId);
        entered.push('SQUAD_SUBMISSION');
        continue;
      }
      return { state, entered };
    }

    if (state.phase === 'SQUAD_SUBMISSION') {
      // SQUAD_SUBMISSION -> SIMULATION (or DONE): every team has locked its eleven, or every team
      // with a manager online has (the rest get their best eleven, as when time is up), or the
      // timer has run out.
      const timeUp = state.phaseEndsAt !== null && Date.parse(state.phaseEndsAt) <= now;
      let lockMissing = timeUp;
      if (!timeUp && !(await allTeamsLocked(roomId))) {
        const online = opts.connectedTeams ? await opts.connectedTeams() : null;
        if (!online || !(await connectedTeamsLocked(roomId, online))) return { state, entered };
        lockMissing = true;
      }
      const next = await endSquadSubmission(roomId, lockMissing);
      if (next) entered.push(next);
      continue;
    }

    return { state, entered };
  }
  return { state: (await readPhase(roomId)).state, entered };
}
