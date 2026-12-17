import { PlayerPosition } from '@prisma/client';
import { PlayerStats, PositionRatings, positionRating } from '../players/positions';
import type { PositionGroup } from '../players/types';
import type { TacticalStrengthStats } from '../lineup/types';

/**
 * What the match engine reads about players and teams, from the catalog's ratings: a player's
 * strength in a lineup place is his rating at that place's position (his overall at his Best
 * Fit, less out of position), and the engine's per-player attributes come from his stats,
 * scaled by how far that place is from his best. Server-only: these numbers never leave it.
 */

type RatedPlayer = PlayerStats & PositionRatings & { overallRating: number; pkTaker?: number };

const avg = (...values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) / values.length);

/** His rating in a place with this position. */
export function slotStrength(player: RatedPlayer, position: PlayerPosition): number {
  return positionRating(player, position);
}

/** The engine's per-player inputs for a player in a place with this position. */
export function enginePlayerInputs(player: RatedPlayer, position: PlayerPosition) {
  const strength = slotStrength(player, position);
  const fit = player.overallRating > 0 ? Math.min(1, strength / player.overallRating) : 1;
  const scaled = (value: number) => Math.round(value * fit);
  return {
    overallRating: strength,
    pace: scaled(avg(player.speed, player.acceleration)),
    shooting: scaled(Math.round(player.finishing * 0.6 + player.kickingPower * 0.2 + player.offensiveAwareness * 0.2)),
    passing: scaled(avg(player.lowPass, player.loftedPass)),
    dribbling: scaled(avg(player.dribbling, player.ballControl, player.tightPossession)),
    defending: scaled(avg(player.defensiveAwareness, player.tackling, player.defensiveEngagement)),
    physical: scaled(avg(player.physicalContact, player.stamina, player.jumping)),
    goalkeeperRating: scaled(avg(player.gkAwareness, player.gkCatching, player.gkParrying, player.gkReflexes, player.gkReach)),
    heading: scaled(avg(player.heading, player.jumping, player.heading)),
    aggression: player.aggression,
    // Penalty skill: the catalog's penalty-taker score when it has one, else his finishing.
    penalties: scaled(player.pkTaker && player.pkTaker > 0 ? avg(player.pkTaker, player.finishing) : player.finishing),
  };
}

/**
 * A lineup's team ratings (stored on the lineup for the engine): the average strength of the
 * eleven, the goalkeeper's, and each line's average strength in its places.
 */
export function lineupStrength(
  placed: Array<{ slot: { assignedPosition: PlayerPosition; positionGroup: PositionGroup; isGoalkeeper: boolean }; player: RatedPlayer }>
): TacticalStrengthStats {
  if (placed.length === 0) {
    return { averageRating: 0, goalkeeperRating: 0, defensiveRating: 0, midfieldRating: 0, attackingRating: 0 };
  }
  const strengths = placed.map((p) => ({ ...p, strength: slotStrength(p.player, p.slot.assignedPosition) }));
  const line = (group: PositionGroup) => {
    const inLine = strengths.filter((s) => s.slot.positionGroup === group);
    return inLine.length > 0 ? avg(...inLine.map((s) => s.strength)) : 0;
  };
  return {
    averageRating: avg(...strengths.map((s) => s.strength)),
    goalkeeperRating: strengths.find((s) => s.slot.isGoalkeeper)?.strength ?? 0,
    defensiveRating: line('DEFENDER'),
    midfieldRating: line('MIDFIELDER'),
    attackingRating: line('ATTACKER'),
  };
}
