import { PlayerPosition, PlayerCategory, AcquisitionType } from '@prisma/client';
import { PositionGroup } from '../players/types';

export interface SquadPlayerItem {
  id: string; // squad record id
  playerId: string;
  name: string;
  photoUrl: string | null;
  /** His Best Fit. */
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  positionGroup: PositionGroup;
  nationality: string | null;
  age: number | null;
  careerStatus?: string;
  performanceCategory?: PlayerCategory;
  /** Lineup builder only: the positions he can play (no ratings are ever sent). */
  playablePositions?: PlayerPosition[];
  purchasePrice: number;
  acquiredVia: AcquisitionType;
  acquiredAt: string;
}

export interface SquadStats {
  totalPlayers: number;
  goalkeepersCount: number;
  defendersCount: number;
  midfieldersCount: number;
  attackersCount: number;
  totalExpenditure: number;
  remainingPurse: number;
  initialPurse: number;
  squadCapacity: number;
  minSquadSize: number;
  availableSlots: number;
  averageRating?: number;
}

export interface TeamSquadDetails {
  teamId: string;
  teamName: string;
  badge: string | null;
  roomId: string;
  roomCode: string;
  roomName: string;
  isCaptain: boolean;
  canEdit: boolean;
  stats: SquadStats;
  playersByGroup: {
    GOALKEEPER: SquadPlayerItem[];
    DEFENDER: SquadPlayerItem[];
    MIDFIELDER: SquadPlayerItem[];
    ATTACKER: SquadPlayerItem[];
  };
  allPlayers: SquadPlayerItem[];
}

export interface SquadValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  canProduceValidEleven: boolean;
}
