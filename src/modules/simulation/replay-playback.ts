import type { MatchReplay, ReplayEntry, ReplayKind, ReplayPeriod, ReplaySide } from './replay-types';

/**
 * How a replay plays: the same clock on the server (which saves the result when the replay has
 * run) and on every page (which animates it). Client-safe, no database access.
 */

/** Seconds of play per real second at 1x: 90 minutes and stoppage time in about 38 seconds. */
export const REPLAY_RATE = 150;
/** Real time per shootout kick at 1x (each kick is 60 s on the replay timeline). */
export const SHOOTOUT_KICK_MS = 1400;
/** Pause at half-time and between the other periods. */
export const BREAK_MS = 1500;
/** The final whistle stays on screen this long before the result counts. */
export const FINAL_HOLD_MS = 2000;

const SHOOTOUT_RATE = 60 / (SHOOTOUT_KICK_MS / 1000);

interface Segment {
  period: ReplayPeriod;
  msStart: number;
  msEnd: number;
  rate: number;
}

function segments(replay: Pick<MatchReplay, 'periods'>): Segment[] {
  const out: Segment[] = [];
  let ms = 0;
  replay.periods.forEach((period, i) => {
    if (i > 0) ms += BREAK_MS;
    const rate = period.period === 5 ? SHOOTOUT_RATE : REPLAY_RATE;
    const length = (period.lengthSec / rate) * 1000;
    out.push({ period, msStart: ms, msEnd: ms + length, rate });
    ms += length;
  });
  return out;
}

/** Real milliseconds the replay takes at 1x, the final hold included. */
export function replayDurationMs(replay: Pick<MatchReplay, 'periods'>): number {
  const segs = segments(replay);
  return Math.round((segs.length > 0 ? segs[segs.length - 1].msEnd : 0) + FINAL_HOLD_MS);
}

const timelineEnd = (replay: Pick<MatchReplay, 'periods'>) => {
  const last = replay.periods[replay.periods.length - 1];
  return last ? last.tlStart + last.lengthSec : 0;
};

/** Replay timeline position (seconds of play) after `ms` real milliseconds at 1x. */
export function timelineAt(replay: Pick<MatchReplay, 'periods'>, ms: number): number {
  for (const seg of segments(replay)) {
    if (ms < seg.msStart) return seg.period.tlStart; // in the break before this period
    if (ms < seg.msEnd) return seg.period.tlStart + ((ms - seg.msStart) / 1000) * seg.rate;
  }
  return timelineEnd(replay);
}

/** Real milliseconds at 1x when the timeline reaches `t`. */
export function msAtTimeline(replay: Pick<MatchReplay, 'periods'>, t: number): number {
  for (const seg of segments(replay)) {
    const end = seg.period.tlStart + seg.period.lengthSec;
    if (t <= end) return seg.msStart + (Math.max(0, t - seg.period.tlStart) / seg.rate) * 1000;
  }
  return replayDurationMs(replay);
}

export function periodAt(replay: Pick<MatchReplay, 'periods'>, t: number): ReplayPeriod | null {
  let found: ReplayPeriod | null = null;
  for (const p of replay.periods) if (t >= p.tlStart) found = p;
  return found;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The match clock at timeline position `t`: "63:12", "45+2", or "PENS". */
export function clockLabel(replay: Pick<MatchReplay, 'periods'>, t: number): string {
  const p = periodAt(replay, t);
  if (!p) return '00:00';
  if (p.period === 5) return 'PENS';
  const sec = Math.max(0, Math.min(p.lengthSec, t - p.tlStart));
  if (sec > p.regularSec) {
    return `${p.startMinute + p.regularSec / 60}+${Math.max(1, Math.ceil((sec - p.regularSec) / 60))}`;
  }
  const total = p.startMinute * 60 + Math.floor(sec);
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** What part of the match is on at `ms` real milliseconds (1x). */
export function phaseLabel(replay: Pick<MatchReplay, 'periods'>, ms: number): string {
  const segs = segments(replay);
  if (segs.length === 0) return '';
  if (ms >= segs[segs.length - 1].msEnd) return segs.some((s) => s.period.period === 5) ? 'Penalties' : segs.length > 2 ? 'After extra time' : 'Full time';
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (ms < seg.msStart) {
      const before = segs[i - 1]?.period.period;
      if (before === 1) return 'Half time';
      if (before === 2) return 'Full time';
      if (before === 3) return 'Extra time break';
      return 'End of extra time';
    }
    if (ms < seg.msEnd) {
      return ({ 1: 'First half', 2: 'Second half', 3: 'Extra time', 4: 'Extra time', 5: 'Penalties' } as const)[seg.period.period];
    }
  }
  return '';
}

/** The display minute of an entry: "63'", "45+2'", "PEN". */
export function minuteLabel(entry: Pick<ReplayEntry, 'minute' | 'added' | 'period'>): string {
  if (entry.period === 5) return 'PEN';
  return entry.added ? `${entry.minute}+${entry.added}'` : `${entry.minute}'`;
}

export interface LiveTeamStats {
  shots: number;
  onTarget: number;
  corners: number;
  fouls: number;
  offsides: number;
  yellow: number;
  red: number;
  saves: number;
}

export interface LiveState {
  score: [number, number];
  pens: [number, number] | null;
  possession: number;
  home: LiveTeamStats;
  away: LiveTeamStats;
  /** Index of the latest entry at or before t (-1 before kick-off). */
  index: number;
}

const SHOT_KINDS: ReadonlySet<ReplayKind> = new Set<ReplayKind>(['SHOT_OFF', 'SHOT_BLOCKED', 'WOODWORK', 'SAVE', 'GOAL', 'PENALTY_GOAL', 'PENALTY_MISS']);
const blank = (): LiveTeamStats => ({ shots: 0, onTarget: 0, corners: 0, fouls: 0, offsides: 0, yellow: 0, red: 0, saves: 0 });
const otherSide = (side: ReplaySide): ReplaySide => (side === 'home' ? 'away' : 'home');

/** Score and running stats at timeline position `t` (all of them at the end of the replay). */
export function liveStateAt(replay: Pick<MatchReplay, 'entries'>, t: number): LiveState {
  const state: LiveState = { score: [0, 0], pens: null, possession: 50, home: blank(), away: blank(), index: -1 };
  replay.entries.forEach((e, i) => {
    if (e.t > t) return;
    state.index = i;
    state.score = e.score;
    state.possession = e.poss;
    if (e.pens) state.pens = e.pens;
    if (!e.side) return;
    const mine = state[e.side];
    const theirs = state[otherSide(e.side)];
    if (SHOT_KINDS.has(e.kind)) {
      mine.shots += 1;
      if (e.onTarget) mine.onTarget += 1;
      if ((e.kind === 'SAVE' || e.kind === 'PENALTY_MISS') && e.onTarget) theirs.saves += 1;
    }
    if (e.kind === 'CORNER') mine.corners += 1;
    if (e.kind === 'FOUL') mine.fouls += 1;
    if (e.kind === 'PENALTY_AWARDED') theirs.fouls += 1;
    if (e.kind === 'OFFSIDE') mine.offsides += 1;
    if (e.kind === 'YELLOW') mine.yellow += 1;
    if (e.kind === 'RED') {
      mine.red += 1;
      if (e.second) mine.yellow += 1;
    }
  });
  return state;
}
