import { Formation, PlayerPosition } from '@prisma/client';
import { FormationConfig, PitchSlot } from './types';
import { CANNOT_PLAY_RATING, POSITION_RATING_FIELD, PositionRatings } from '../players/positions';
import { isPlayerEligibleForPosition } from '../players/rating-pricing';

/**
 * The four formations a team can field (4-3-3 is the default). Every place is one of the catalog's
 * 13 positions, and a player's strength in a place is his rating at that position: anyone may play
 * anywhere he is rated above 40, so playing out of position costs rating rather than being refused.
 */
export const DEFAULT_FORMATION: Formation = Formation.F_433;

export const FORMATIONS_MAP: Record<Formation, FormationConfig> = {
  F_433: {
    id: Formation.F_433,
    code: '4-3-3',
    displayName: '4-3-3 Attack',
    category: '4-DEFENDER',
    description: 'Wide attacking shape: a holding midfielder behind two central midfielders, with two wing forwards either side of the centre forward.',
    defenderCount: 4,
    midfielderCount: 3,
    attackerCount: 3,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'dmf', roleName: 'Defensive Midfield', assignedPosition: PlayerPosition.DMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'cmf1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 32, pitchCoordinateY: 58, isGoalkeeper: false },
      { slotId: 'cmf2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 68, pitchCoordinateY: 58, isGoalkeeper: false },
      { slotId: 'lwf', roleName: 'Left Wing Forward', assignedPosition: PlayerPosition.LWF, positionGroup: 'ATTACKER', pitchCoordinateX: 18, pitchCoordinateY: 78, isGoalkeeper: false },
      { slotId: 'cf', roleName: 'Centre Forward', assignedPosition: PlayerPosition.CF, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
      { slotId: 'rwf', roleName: 'Right Wing Forward', assignedPosition: PlayerPosition.RWF, positionGroup: 'ATTACKER', pitchCoordinateX: 82, pitchCoordinateY: 78, isGoalkeeper: false },
    ],
  },
  F_442: {
    id: Formation.F_442,
    code: '4-4-2',
    displayName: '4-4-2 Classic',
    category: '4-DEFENDER',
    description: 'Two banks of four: wide midfielders on both flanks and two centre forwards up front.',
    defenderCount: 4,
    midfielderCount: 4,
    attackerCount: 2,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'lmf', roleName: 'Left Midfield', assignedPosition: PlayerPosition.LMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 16, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'cmf1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 54, isGoalkeeper: false },
      { slotId: 'cmf2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 54, isGoalkeeper: false },
      { slotId: 'rmf', roleName: 'Right Midfield', assignedPosition: PlayerPosition.RMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 84, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'cf1', roleName: 'Left Centre Forward', assignedPosition: PlayerPosition.CF, positionGroup: 'ATTACKER', pitchCoordinateX: 38, pitchCoordinateY: 86, isGoalkeeper: false },
      { slotId: 'cf2', roleName: 'Right Centre Forward', assignedPosition: PlayerPosition.CF, positionGroup: 'ATTACKER', pitchCoordinateX: 62, pitchCoordinateY: 86, isGoalkeeper: false },
    ],
  },
  F_352: {
    id: Formation.F_352,
    code: '3-5-2',
    displayName: '3-5-2 Wing-Backs',
    category: '3-DEFENDER',
    description: 'Three centre-backs, wide midfielders who cover the whole flank, a holding midfielder with two central midfielders, and a second striker beside the centre forward.',
    defenderCount: 3,
    midfielderCount: 5,
    attackerCount: 2,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 26, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 74, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'lmf', roleName: 'Left Wide Midfield', assignedPosition: PlayerPosition.LMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 12, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'dmf', roleName: 'Defensive Midfield', assignedPosition: PlayerPosition.DMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'rmf', roleName: 'Right Wide Midfield', assignedPosition: PlayerPosition.RMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 88, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cmf1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 35, pitchCoordinateY: 60, isGoalkeeper: false },
      { slotId: 'cmf2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 65, pitchCoordinateY: 60, isGoalkeeper: false },
      { slotId: 'ss', roleName: 'Second Striker', assignedPosition: PlayerPosition.SS, positionGroup: 'ATTACKER', pitchCoordinateX: 38, pitchCoordinateY: 84, isGoalkeeper: false },
      { slotId: 'cf', roleName: 'Centre Forward', assignedPosition: PlayerPosition.CF, positionGroup: 'ATTACKER', pitchCoordinateX: 62, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
  F_4231: {
    id: Formation.F_4231,
    code: '4-2-3-1',
    displayName: '4-2-3-1 Wide',
    category: '4-DEFENDER',
    description: 'Two holding midfielders shield the back four behind an attacking midfielder and two wing forwards, with a lone centre forward.',
    defenderCount: 4,
    midfielderCount: 5,
    attackerCount: 1,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'dmf1', roleName: 'Left Defensive Midfield', assignedPosition: PlayerPosition.DMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'dmf2', roleName: 'Right Defensive Midfield', assignedPosition: PlayerPosition.DMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'lwf', roleName: 'Left Wing Forward', assignedPosition: PlayerPosition.LWF, positionGroup: 'ATTACKER', pitchCoordinateX: 18, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'amf', roleName: 'Attacking Midfield', assignedPosition: PlayerPosition.AMF, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'rwf', roleName: 'Right Wing Forward', assignedPosition: PlayerPosition.RWF, positionGroup: 'ATTACKER', pitchCoordinateX: 82, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'cf', roleName: 'Centre Forward', assignedPosition: PlayerPosition.CF, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
};

export function getFormationConfig(formation: Formation): FormationConfig {
  const config = FORMATIONS_MAP[formation];
  if (!config) {
    throw new Error(`Unsupported formation: ${formation}`);
  }
  return config;
}

export function getAllFormations(): FormationConfig[] {
  return Object.values(FORMATIONS_MAP);
}

/** The position code the pitch shows for a place. */
export function slotLabel(slot: Pick<PitchSlot, 'assignedPosition' | 'label'>): string {
  return slot.label ?? slot.assignedPosition;
}

/**
 * What is known about where a player can play: his rating columns (server side), or only the list
 * of positions he can play (the lineup page, which never receives ratings).
 */
export type RatedPlayer = Partial<PositionRatings> & { playablePositions?: PlayerPosition[] };

/** Server side: his rating in a place, his rating at its position (undefined when not loaded). */
export function slotRating(slot: Pick<PitchSlot, 'assignedPosition'>, player: RatedPlayer): number | undefined {
  const value = player[POSITION_RATING_FIELD[slot.assignedPosition]];
  return typeof value === 'number' ? value : undefined;
}

/** He plays the place at his Best Fit or his second position (no rating lost to playing out of position). */
export function isNaturalFit(
  slot: Pick<PitchSlot, 'assignedPosition'>,
  player: { primaryPosition: PlayerPosition; secondaryPosition?: PlayerPosition | null }
): boolean {
  return player.primaryPosition === slot.assignedPosition || player.secondaryPosition === slot.assignedPosition;
}

/**
 * Whether a player may take a place: he is rated above 40 at its position (on the page: the
 * position is in his playable list). Without either, only his Best Fit and second position count
 * (goalkeepers in goal only).
 */
export function isSlotCompatible(
  slot: PitchSlot,
  player: { primaryPosition: PlayerPosition; secondaryPosition?: PlayerPosition | null } & RatedPlayer
): boolean {
  if (player.playablePositions) return player.playablePositions.includes(slot.assignedPosition);
  const rating = slotRating(slot, player);
  if (rating !== undefined) return rating > CANNOT_PLAY_RATING;
  if (slot.isGoalkeeper) {
    return player.primaryPosition === PlayerPosition.GK || player.secondaryPosition === PlayerPosition.GK;
  }
  if (player.primaryPosition === PlayerPosition.GK) return false;
  return isPlayerEligibleForPosition(player, slot.assignedPosition);
}
