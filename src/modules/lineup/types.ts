import { Formation, LineupStatus, PlayerPosition } from '@prisma/client';
import { PositionGroup } from '../players/types';
import { SquadPlayerItem } from '../squad/types';

export { Formation, LineupStatus };

export type FormationCategory = '4-DEFENDER' | '3-DEFENDER' | '5-DEFENDER';

export interface PitchSlot {
  slotId: string;
  roleName: string;
  assignedPosition: PlayerPosition;
  /**
   * What the pitch shows for this place when it differs from `assignedPosition`: the database has no
   * wide-midfield or wing-back positions, so LM/RM places take LW/RW players and LWB/RWB places take
   * LB/RB players. Display only: eligibility and the match engine use `assignedPosition`/`positionGroup`.
   */
  label?: 'LM' | 'RM' | 'LWB' | 'RWB';
  positionGroup: PositionGroup;
  pitchCoordinateX: number; // 0 (left) to 100 (right)
  pitchCoordinateY: number; // 0 (own goal) to 100 (opponent goal)
  isGoalkeeper: boolean;
}

export interface FormationConfig {
  id: Formation;
  code: string;
  displayName: string;
  category: FormationCategory;
  description: string;
  defenderCount: number;
  midfielderCount: number;
  attackerCount: number;
  slots: PitchSlot[];
}

export interface LineupSlotAssignment {
  slotId: string;
  playerId: string;
}

/**
 * Lineup panel figures returned to clients. These are positional selection counts
 * (filled slots, GK assigned 1/0, defenders/midfielders/attackers selected), NOT
 * rating-derived values: hidden player ratings are never exposed in responses.
 * The rating-based strength values are stored on FinalLineup for simulation only.
 */
export interface TacticalStrengthStats {
  averageRating: number;
  goalkeeperRating: number;
  defensiveRating: number;
  midfieldRating: number;
  attackingRating: number;
}

export interface PlayerInSlot {
  slot: PitchSlot;
  player: SquadPlayerItem | null;
  isEligible: boolean;
  eligibilityReason?: string;
}

export interface FinalLineupDetails {
  id: string;
  teamId: string;
  teamName: string;
  roomId: string;
  roomCode: string;
  formation: Formation;
  status: LineupStatus;
  version: number;
  submittedAt: string | null;
  lockedAt: string | null;
  isValid: boolean;
  stats: TacticalStrengthStats;
  startingXI: PlayerInSlot[];
  bench: SquadPlayerItem[];
  isCaptain: boolean;
  canEdit: boolean;
}

export interface LineupValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  stats: TacticalStrengthStats;
}
