import { PlayerPosition, PlayerCategory, CareerStatus } from '@prisma/client';
import type { PlayerStats, PositionRatings } from './positions';

export type PositionGroup = 'GOALKEEPER' | 'DEFENDER' | 'MIDFIELDER' | 'ATTACKER';

export const POSITION_TO_GROUP: Record<PlayerPosition, PositionGroup> = {
  GK: 'GOALKEEPER',
  CB: 'DEFENDER',
  LB: 'DEFENDER',
  RB: 'DEFENDER',
  DMF: 'MIDFIELDER',
  CMF: 'MIDFIELDER',
  AMF: 'MIDFIELDER',
  LMF: 'MIDFIELDER',
  RMF: 'MIDFIELDER',
  LWF: 'ATTACKER',
  RWF: 'ATTACKER',
  SS: 'ATTACKER',
  CF: 'ATTACKER',
};

export const GROUP_TO_POSITIONS: Record<PositionGroup, PlayerPosition[]> = {
  GOALKEEPER: [PlayerPosition.GK],
  DEFENDER: [PlayerPosition.CB, PlayerPosition.LB, PlayerPosition.RB],
  MIDFIELDER: [PlayerPosition.DMF, PlayerPosition.CMF, PlayerPosition.AMF, PlayerPosition.LMF, PlayerPosition.RMF],
  ATTACKER: [PlayerPosition.LWF, PlayerPosition.RWF, PlayerPosition.SS, PlayerPosition.CF],
};

/** The CSV's set-piece and role columns. */
export interface PlayerSetPieces {
  shortFkTaker: number;
  longFkTaker: number;
  captaincy: number;
  fkTaker2: number;
  leftCkTaker: number;
  rightCkTaker: number;
  pkTaker: number;
  joinsAttack: number;
}

/** Everything a catalog row (prisma/data/players.csv) holds about a player besides his name. */
export type PlayerCatalogFields = PlayerStats & PlayerSetPieces & PositionRatings;

export interface PlayerInput extends PlayerCatalogFields {
  id?: string;
  name: string;
  photoUrl?: string | null;
  primaryPosition: PlayerPosition;
  secondaryPosition?: PlayerPosition | null;
  nationality?: string | null;
  age?: number | null;
  activeYears?: string | null;
  careerStatus?: CareerStatus;
  previousClubs?: string[];
  bio?: string | null;
  /** His best position rating (at primaryPosition, his Best Fit). */
  overallRating: number;
  /** Price tier, from overallRating (rating-pricing.ts). */
  performanceCategory: PlayerCategory;
  basePrice?: number;
}

export interface PlayerFilter {
  search?: string;
  position?: PlayerPosition;
  positionGroup?: PositionGroup;
  category?: PlayerCategory;
  nationality?: string;
  careerStatus?: CareerStatus;
  limit?: number;
  offset?: number;
}

export interface RoundCompositionConfig {
  defenders: number;
  midfielders: number;
  attackers: number;
  goalkeepers: number;
}

export const DEFAULT_ROUND_COMPOSITION: RoundCompositionConfig = {
  defenders: 2,
  midfielders: 2,
  attackers: 2,
  goalkeepers: 1,
};

export interface CategoryWeightsConfig {
  LEGEND: number;
  STAR: number;
  ESTABLISHED: number;
  EMERGING: number;
  AVERAGE: number;
  LOWER: number;
}

export const DEFAULT_CATEGORY_WEIGHTS: CategoryWeightsConfig = {
  LEGEND: 10,
  STAR: 15,
  ESTABLISHED: 25,
  EMERGING: 15,
  AVERAGE: 20,
  LOWER: 15,
};

export interface PlayerImportRowError {
  rowNumber: number;
  id?: string;
  name?: string;
  errors: string[];
  rawData: any;
}

export interface PlayerImportValidationReport {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  existingSkipped: number;
  newPlayers: number;
  errors: PlayerImportRowError[];
  validPlayers: PlayerInput[];
  existingIds: string[];
  duplicateIds: string[];
}

export interface PlayerImportResult {
  success: boolean;
  report: PlayerImportValidationReport;
  insertedCount: number;
  insertedPlayers: Array<{
    id: string;
    name: string;
    primaryPosition: PlayerPosition;
    overallRating: number;
    basePrice: number;
  }>;
}
