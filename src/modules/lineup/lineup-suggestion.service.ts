import { prisma } from '@/lib/prisma';
import { Formation, PlayerPosition } from '@prisma/client';
import { LineupSlotAssignment } from './types';
import { getAllFormations, getFormationConfig } from './formation.service';
import { bestAssignment } from '../squad/squad-positions';
import { CANNOT_PLAY_RATING, PositionRatings, positionRating } from '../players/positions';

export interface SuggestionResult {
  formation: Formation;
  assignments: LineupSlotAssignment[];
  filledCount: number;
  unfilledSlots: string[];
  /** Every slot is filled: a legal starting eleven. */
  isComplete: boolean;
  /**
   * Formations this squad can fill completely, strongest first. No ratings are exposed;
   * the order only says which formation gives the stronger eleven.
   */
  playableFormations: Formation[];
}

type SuggestionPlayer = PositionRatings & {
  id: string;
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  rating: number;
};

/** His rating in a place of this position (null: rated 40 there, he cannot play it). */
function ratingAt(p: SuggestionPlayer, position: PlayerPosition): number | null {
  const r = positionRating(p, position);
  return r > CANNOT_PLAY_RATING ? r : null;
}

function strongestFor(formation: Formation, players: SuggestionPlayer[]) {
  const slots = getFormationConfig(formation).slots;
  const best = bestAssignment(
    slots.map((s) => s.assignedPosition),
    players,
    ratingAt
  );
  const assignments: LineupSlotAssignment[] = [];
  const unfilledSlots: string[] = [];
  slots.forEach((slot, i) => {
    const p = best.slotPlayer[i];
    if (p >= 0) assignments.push({ slotId: slot.slotId, playerId: players[p].id });
    else unfilledSlots.push(slot.slotId);
  });
  return { assignments, unfilledSlots, filled: best.filled, totalRating: best.totalRating, slotCount: slots.length };
}

/**
 * The strongest starting eleven for a team in a formation. Exact: as many slots filled as
 * the squad allows (a player can take any place he is rated above 40 at), then the highest
 * total of each player's rating at his place. Also lists every formation the squad can fill completely, strongest first, so a
 * manager whose squad cannot play the chosen formation knows which ones it can.
 */
export async function generateLineupSuggestion(teamId: string, formation: Formation): Promise<SuggestionResult> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: { squad: { include: { player: true } } },
  });

  const players: SuggestionPlayer[] = (team?.squad ?? [])
    .map((s) => ({
      ...s.player,
      id: s.playerId,
      rating: s.player.overallRating,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); // stable input: same squad, same answer

  const chosen = strongestFor(formation, players);
  const playableFormations = getAllFormations()
    .map((f, order) => ({ id: f.id, order, ...strongestFor(f.id, players) }))
    .filter((f) => f.filled === f.slotCount)
    .sort((a, b) => b.totalRating - a.totalRating || a.order - b.order)
    .map((f) => f.id);

  return {
    formation,
    assignments: chosen.assignments,
    filledCount: chosen.filled,
    unfilledSlots: chosen.unfilledSlots,
    isComplete: chosen.filled === chosen.slotCount,
    playableFormations,
  };
}
