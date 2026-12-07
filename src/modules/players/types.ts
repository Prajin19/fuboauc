import { PlayerPosition, PlayerCategory, CareerStatus } from '@prisma/client';

export type PositionGroup = 'GOALKEEPER' | 'DEFENDER' | 'MIDFIELDER' | 'ATTACKER';

export const POSITION_TO_GROUP: Record<PlayerPosition, PositionGroup> = {
  GK: 'GOALKEEPER',
  CB: 'DEFENDER',
  LB: 'DEFENDER',
  RB: 'DEFENDER',
  CDM: 'MIDFIELDER',
  CM: 'MIDFIELDER',
  CAM: 'MIDFIELDER',
  LW: 'ATTACKER',
  RW: 'ATTACKER',
  ST: 'ATTACKER',
};

export const GROUP_TO_POSITIONS: Record<PositionGroup, PlayerPosition[]> = {
  GOALKEEPER: [PlayerPosition.GK],
  DEFENDER: [PlayerPosition.CB, PlayerPosition.LB, PlayerPosition.RB],
  MIDFIELDER: [PlayerPosition.CDM, PlayerPosition.CM, PlayerPosition.CAM],
  ATTACKER: [PlayerPosition.LW, PlayerPosition.RW, PlayerPosition.ST],
};

export interface PlayerAttributes {
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  goalkeeperRating: number;
}

export interface PlayerInput {
  id?: string;
  name: string;
  photoUrl?: string | null;
  primaryPosition: PlayerPosition;
  secondaryPosition?: PlayerPosition | null;
  nationality: string;
  age: number;
  activeYears?: string | null;
  careerStatus?: CareerStatus;
  previousClubs?: string[];
  bio?: string | null;
  overallRating: number;
  performanceCategory: PlayerCategory;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  goalkeeperRating?: number;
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
    nationality: string;
    age: number;
    basePrice: number;
  }>;
}
