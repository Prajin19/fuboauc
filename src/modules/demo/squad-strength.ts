import { PlayerPosition } from '@prisma/client';
import { FORMATIONS_MAP } from '../lineup/formation.service';
import { bestAssignment, PositionedPlayer } from '../squad/squad-positions';

/**
 * Squad strength for the practice auction's results and for the AI's own judgement of how much
 * a player would improve its team. Ratings stay on the server: only these totals are shown.
 */

export interface RatedPlayer extends PositionedPlayer {
  rating: number;
}

const FORMATIONS = Object.values(FORMATIONS_MAP).map((f) => ({
  code: f.code,
  positions: f.slots.map((s) => s.assignedPosition),
}));

export interface BestEleven {
  formation: string;
  /** Slots with a player (11 = a legal eleven). */
  filled: number;
  /** Sum of the starters' ratings (an empty slot adds nothing). */
  totalRating: number;
  /** Squad index per slot, -1 when empty, in the formation's slot order. */
  slotPlayer: number[];
  positions: PlayerPosition[];
}

/** The strongest eleven the squad can field: most slots filled, then the highest total rating. */
export function bestEleven(players: RatedPlayer[]): BestEleven {
  let best: BestEleven | null = null;
  for (const f of FORMATIONS) {
    const a = bestAssignment(f.positions, players);
    if (!best || a.filled > best.filled || (a.filled === best.filled && a.totalRating > best.totalRating)) {
      best = { formation: f.code, filled: a.filled, totalRating: a.totalRating, slotPlayer: a.slotPlayer, positions: f.positions };
    }
  }
  return best!;
}

/** Weight of the starting eleven in the strength score; the rest goes to the best substitutes. */
export const ELEVEN_WEIGHT = 0.9;
/** Substitutes that count for depth. */
export const DEPTH_PLAYERS = 3;
/** A missing substitute counts as a player of this rating (a free replacement, below the catalog's 90-110). */
export const REPLACEMENT_RATING = 85;

export interface SquadStrength {
  /** 90% the eleven's average overall (empty slots count 0), 10% the best 3 substitutes. */
  score: number;
  elevenAverage: number;
  depthAverage: number;
  formation: string;
  canFieldEleven: boolean;
  /** Squad indexes of the starters, in slot order (-1 for an empty slot), with each slot's position. */
  eleven: Array<{ position: PlayerPosition; index: number }>;
  /** Squad indexes of the other players, strongest first. */
  bench: number[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function squadStrength(players: RatedPlayer[]): SquadStrength {
  const xi = bestEleven(players);
  const starters = new Set(xi.slotPlayer.filter((i) => i >= 0));
  const bench = players
    .map((_, i) => i)
    .filter((i) => !starters.has(i))
    .sort((a, b) => players[b].rating - players[a].rating);
  const depth = bench.slice(0, DEPTH_PLAYERS).map((i) => players[i].rating);
  while (depth.length < DEPTH_PLAYERS) depth.push(REPLACEMENT_RATING);
  const elevenAverage = xi.totalRating / 11;
  const depthAverage = depth.reduce((s, r) => s + r, 0) / DEPTH_PLAYERS;
  return {
    score: round1(ELEVEN_WEIGHT * elevenAverage + (1 - ELEVEN_WEIGHT) * depthAverage),
    elevenAverage: round1(elevenAverage),
    depthAverage: round1(depthAverage),
    formation: xi.formation,
    canFieldEleven: xi.filled === 11,
    eleven: xi.positions.map((position, s) => ({ position, index: xi.slotPlayer[s] })),
    bench,
  };
}

/**
 * Ranks teams by strength score; equal scores (to one decimal) go to the team with more money
 * left. Returns the teams in ranking order.
 */
export function rankByStrength<T extends { score: number; purseLeft: number }>(teams: T[]): T[] {
  return [...teams].sort((a, b) => b.score - a.score || b.purseLeft - a.purseLeft);
}
