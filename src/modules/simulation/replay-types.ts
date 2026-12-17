/**
 * The public replay of a simulated match: what the tournament page animates and the stats it
 * shows. Client-safe (types only). It carries names, positions, the events of the match and
 * performance numbers from those events, never a player's hidden ratings or stats.
 */

export type ReplaySide = 'home' | 'away';

export type ReplayKind =
  | 'KICK_OFF'
  | 'HALF_TIME'
  | 'SECOND_HALF'
  | 'FULL_TIME'
  | 'EXTRA_TIME'
  | 'EXTRA_HALF_TIME'
  | 'EXTRA_SECOND_HALF'
  | 'END_EXTRA_TIME'
  | 'BUILD_UP'
  | 'TACKLE'
  | 'INTERCEPTION'
  | 'SHOT_OFF'
  | 'SHOT_BLOCKED'
  | 'WOODWORK'
  | 'SAVE'
  | 'GOAL'
  | 'CORNER'
  | 'FOUL'
  | 'OFFSIDE'
  | 'YELLOW'
  | 'RED'
  | 'PENALTY_AWARDED'
  | 'PENALTY_GOAL'
  | 'PENALTY_MISS'
  | 'SHOOTOUT_START'
  | 'SHOOTOUT_GOAL'
  | 'SHOOTOUT_MISS'
  | 'SHOOTOUT_END';

/** 1, 2: halves; 3, 4: extra time; 5: penalty shootout. */
export type ReplayPeriodNumber = 1 | 2 | 3 | 4 | 5;

export interface ReplayPeriod {
  period: ReplayPeriodNumber;
  /** Match minute the period starts at (0, 45, 90, 105; 120 for the shootout). */
  startMinute: number;
  /** Regular length in seconds (2700 a half, 900 an extra-time half, 0 the shootout). */
  regularSec: number;
  /** Played length in seconds, stoppage time included (for the shootout, its kicks' time). */
  lengthSec: number;
  /** Where the period starts on the replay timeline (seconds of play before it). */
  tlStart: number;
}

export interface ReplayEntry {
  /** Replay timeline position in seconds (play time since kick-off, across periods). */
  t: number;
  period: ReplayPeriodNumber;
  /** Display minute: 63 for 63', 45 for 45+2' (with added = 2). */
  minute: number;
  added?: number;
  kind: ReplayKind;
  side?: ReplaySide;
  /** The acting player (scorer, shooter, tackler, booked player, penalty taker). */
  player?: string;
  /** The second player (assist, fouled or tackled player, goalkeeper who saved). */
  other?: string;
  /** Ball position: x 0-100 from the home goal to the away goal, y 0-100 across the pitch. */
  ball: [number, number];
  /** Commentary line; absent for moments that only move the ball and the stats. */
  text?: string;
  /** Score after this moment. */
  score: [number, number];
  /** Shootout score after this kick. */
  pens?: [number, number];
  /** Home possession so far, in percent. */
  poss: number;
  /** Chance quality of a shot (0-1). */
  xg?: number;
  /** A shot on target (goal or save). */
  onTarget?: boolean;
  /** A red card for a second booking. */
  second?: boolean;
}

export interface ReplayPlayer {
  id: string;
  name: string;
  /** Position played in this match (the lineup place). */
  position: string;
  /** Lineup place on the lineup pitch: x 0-100 across, y 0-100 from own goal (GK ~10). */
  x: number;
  y: number;
  number: number;
}

export interface ReplayTeam {
  teamId: string;
  name: string;
  formation: string;
  players: ReplayPlayer[];
}

export interface ReplayTeamStats {
  possession: number;
  shots: number;
  onTarget: number;
  xg: number;
  bigChances: number;
  corners: number;
  fouls: number;
  offsides: number;
  yellow: number;
  red: number;
  saves: number;
  passes: number;
  passAccuracy: number;
  tackles: number;
}

/** One player's match: performance numbers only. */
export interface PlayerMatchStat {
  id: string;
  side: ReplaySide;
  /** Match performance rating, 3.0-10.0, from what he did in this match. */
  matchRating: number;
  goals: number;
  assists: number;
  shots: number;
  onTarget: number;
  keyPasses: number;
  tackles: number;
  saves: number;
  yellow: number;
  red: boolean;
  /** Minutes on the pitch (less when sent off). */
  minutes: number;
}

export interface MatchReplay {
  version: 1;
  seed: string;
  home: ReplayTeam;
  away: ReplayTeam;
  periods: ReplayPeriod[];
  entries: ReplayEntry[];
  stats: { home: ReplayTeamStats; away: ReplayTeamStats };
  players: PlayerMatchStat[];
  mvp: { playerId: string; side: ReplaySide; matchRating: number; reason: string };
  score: [number, number];
  pens: [number, number] | null;
}

/** The match the server is playing right now, as every page of the room watches it. */
export interface LiveMatchItem {
  matchId: string;
  roundNumber: number;
  matchOrder: number;
  stage: string;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  kickoffAt: string;
  /** Milliseconds of the replay already played when this was sent (clock-skew free). */
  elapsedMs: number;
  replay: MatchReplay;
}
