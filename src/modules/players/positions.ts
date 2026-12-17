import { PlayerPosition } from '@prisma/client';

/**
 * The catalog's 13 positions (prisma/data/players.csv) and what a player is worth at each.
 * Client-safe: no database access. Every player has a rating at every position; 40 means he
 * cannot play there. His overall is his best rating (at his Best Fit, `primaryPosition`).
 */

export const POSITIONS: readonly PlayerPosition[] = [
  'GK', 'CB', 'LB', 'RB', 'DMF', 'CMF', 'AMF', 'LMF', 'RMF', 'LWF', 'RWF', 'SS', 'CF',
] as const;

/** A position rating at or below this: he cannot play there. */
export const CANNOT_PLAY_RATING = 40;

/**
 * A second position is his best other position rated at most this far below his overall. The
 * squad and auction rules count a player for his Best Fit and that second position.
 */
export const SECOND_POSITION_MARGIN = 3;

export const POSITION_RATING_FIELD = {
  GK: 'ratingGK',
  CB: 'ratingCB',
  LB: 'ratingLB',
  RB: 'ratingRB',
  DMF: 'ratingDMF',
  CMF: 'ratingCMF',
  AMF: 'ratingAMF',
  LMF: 'ratingLMF',
  RMF: 'ratingRMF',
  LWF: 'ratingLWF',
  RWF: 'ratingRWF',
  SS: 'ratingSS',
  CF: 'ratingCF',
} as const satisfies Record<PlayerPosition, string>;

export type PositionRatingField = (typeof POSITION_RATING_FIELD)[PlayerPosition];
export type PositionRatings = Record<PositionRatingField, number>;

export const POSITION_NAMES: Record<PlayerPosition, string> = {
  GK: 'Goalkeeper',
  CB: 'Centre-back',
  LB: 'Left-back',
  RB: 'Right-back',
  DMF: 'Defensive midfielder',
  CMF: 'Central midfielder',
  AMF: 'Attacking midfielder',
  LMF: 'Left midfielder',
  RMF: 'Right midfielder',
  LWF: 'Left wing forward',
  RWF: 'Right wing forward',
  SS: 'Second striker',
  CF: 'Centre forward',
};

/** His rating at a position (his overall when the position ratings were not loaded). */
export function positionRating(
  player: Partial<PositionRatings> & { overallRating?: number | null },
  position: PlayerPosition
): number {
  const value = player[POSITION_RATING_FIELD[position]];
  if (typeof value === 'number') return value;
  return player.overallRating ?? CANNOT_PLAY_RATING;
}

/**
 * The positions he can play (rated above 40 there), for the lineup builder. Only this yes/no list
 * goes to users, never the ratings themselves.
 */
export function playablePositionsOf(player: Partial<PositionRatings>): PlayerPosition[] {
  return POSITIONS.filter((pos) => {
    const value = player[POSITION_RATING_FIELD[pos]];
    return typeof value === 'number' && value > CANNOT_PLAY_RATING;
  });
}

/** His overall (best position rating) and Best Fit, from his ratings. */
export function bestPosition(ratings: Record<PlayerPosition, number>): { position: PlayerPosition; rating: number } {
  let best: PlayerPosition = POSITIONS[0];
  for (const pos of POSITIONS) if (ratings[pos] > ratings[best]) best = pos;
  return { position: best, rating: ratings[best] };
}

/** His second position: the best other one within SECOND_POSITION_MARGIN of his overall (null: none). */
export function secondPosition(ratings: Record<PlayerPosition, number>, bestFit: PlayerPosition): PlayerPosition | null {
  const overall = Math.max(...POSITIONS.map((p) => ratings[p]));
  let second: PlayerPosition | null = null;
  for (const pos of POSITIONS) {
    if (pos === bestFit) continue;
    const r = ratings[pos];
    if (r <= CANNOT_PLAY_RATING || r < overall - SECOND_POSITION_MARGIN) continue;
    if (second === null || r > ratings[second]) second = pos;
  }
  return second;
}

// ---- Stats ----

export const STAT_LABELS = {
  offensiveAwareness: 'Offensive Awareness',
  ballControl: 'Ball Control',
  dribbling: 'Dribbling',
  tightPossession: 'Tight Possession',
  lowPass: 'Low Pass',
  loftedPass: 'Lofted Pass',
  finishing: 'Finishing',
  heading: 'Heading',
  placeKicking: 'Place Kicking',
  curl: 'Curl',
  defensiveAwareness: 'Defensive Awareness',
  tackling: 'Tackling',
  aggression: 'Aggression',
  defensiveEngagement: 'Defensive Engagement',
  gkAwareness: 'GK Awareness',
  gkCatching: 'GK Catching',
  gkParrying: 'GK Parrying',
  gkReflexes: 'GK Reflexes',
  gkReach: 'GK Reach',
  speed: 'Speed',
  acceleration: 'Acceleration',
  kickingPower: 'Kicking Power',
  jumping: 'Jumping',
  physicalContact: 'Physical Contact',
  balance: 'Balance',
  stamina: 'Stamina',
} as const;

export type StatField = keyof typeof STAT_LABELS;
export type PlayerStats = Record<StatField, number>;
