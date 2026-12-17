import {
  AuctionStatus,
  AuctionEventType,
  LotStatus,
  RoundStatus,
  RoomStatus,
  PlayerCategory,
  PlayerPosition,
  AuctionMode,
} from '@prisma/client';
import { ScoutingPlayerDto } from '../players/scouting-dto';
import type { SquadNeeds } from '../squad/squad-positions';

export { AuctionStatus, AuctionEventType, LotStatus, RoundStatus, AuctionMode };
export type { ScoutingPlayerDto, SquadNeeds };

export interface PlayerDetails {
  id: string;
  name: string;
  photoUrl: string | null;
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  nationality: string | null;
  age: number | null;
  activeYears: string | null;
  careerStatus: string;
  previousClubs: any;
  bio: string | null;
  basePrice: number;
  overallRating: number;
  performanceCategory: PlayerCategory;
}

export interface CurrentLotInfo {
  lotId: string;
  lotOrder: number;
  roundNumber: number;
  roundId: string;
  status: LotStatus;
  basePrice: number;
  currentPrice: number;
  currentWinningTeamId: string | null;
  currentWinningTeamName: string | null;
  timerEndsAt: string | null;
  isReintroduced: boolean;
  appearanceCount?: number;
  player: ScoutingPlayerDto;
}

export interface PurchasedPlayerItem {
  id: string;
  name: string;
  primaryPosition: string;
  positionGroup: 'GK' | 'DEF' | 'MID' | 'ATT';
  price: number;
  nationality?: string;
  purchasedAt?: string;
  roundNumber?: number;
}

export interface AuctionTeamScoreboardItem {
  teamId: string;
  teamName: string;
  captainUsername: string;
  purse: number;
  initialPurse: number;
  playersCount: number;
  maxSlots: number;
  remainingSlots: number;
  totalSpent: number;
  positionCounts: {
    GK: number;
    DEF: number;
    MID: number;
    ATT: number;
  };
  purchasedPlayers: PurchasedPlayerItem[];
  lastPurchasedPlayer?: {
    id: string;
    name: string;
    price: number;
    position: string;
  } | null;
  /** What the squad still needs to field a legal eleven (positions are public; no ratings). */
  squadNeeds?: SquadNeeds;
}

export interface BidItem {
  id: string;
  lotId: string;
  teamId: string;
  teamName: string;
  userId: string;
  username: string;
  amount: number;
  timestamp: string;
}

export interface SaleItem {
  lotId: string;
  playerId: string;
  playerName: string;
  playerPosition: string;
  playerCategory?: string;
  teamId: string | null;
  teamName: string | null;
  price: number;
  isSold: boolean;
  timestamp: string;
}

export interface TeamAffordabilityInfo {
  teamId: string;
  remainingPurse: number;
  playersPurchased: number;
  squadTarget: number;
  remainingSlots: number;
  reserveSlots: number;
  requiredReserve: number;
  spendableBudget: number;
  maxAffordableBid: number;
  warning?: string | null;
  insufficientPlayers: boolean;
  /** Positions the reserve keeps money for (cheapest players who complete a legal eleven). */
  reservedForPositions?: PlayerPosition[];
}

export interface AuctionSettingsSnapshot {
  initialPurse: number;
  squadSize: number;
  minPlayers: number;
  maxPlayers: number;
  playersPerRound: number;
  baseCountdownSeconds: number;
  bidIncrement: number;
  antiSnipingSeconds: number;
  antiSnipingExtensionSeconds: number;
  allowUnsoldReturn: boolean;
  tradingDurationMinutes: number;
  auctionMode: AuctionMode | null;
}

export interface AuctionSnapshot {
  roomId: string;
  roomCode: string;
  roomName: string;
  roomStatus: RoomStatus;
  auctionStatus: AuctionStatus;
  currentRoundNumber: number;
  totalRounds: number;
  currentLot: CurrentLotInfo | null;
  highestBid: number | null;
  highestBidder: {
    teamId: string;
    teamName: string;
    userId: string;
    username: string;
  } | null;
  timerEndsAt: string | null;
  remainingSeconds: number;
  isPaused: boolean;
  version: number;
  teams: AuctionTeamScoreboardItem[];
  recentBids: BidItem[];
  recentSales: SaleItem[];
  settings: AuctionSettingsSnapshot;
  adminId: string;
  eligibleUnsoldCount?: number;
  remainingLotsInRound?: number;
  /** All lots of the current round, whatever their status (0 when no lot is current). */
  lotsInRound?: number;
  isCurrentUserAdmin?: boolean;
  canResumeUnsold?: boolean;
  /** The auction ended because no team could afford any of the players left. */
  endedBecauseNoTeamCanAfford?: boolean;
  myAffordability?: TeamAffordabilityInfo | null;
  /** The server's clock when this snapshot was made (clients count down on the server's time). */
  serverNow?: string;
  /** The first lot is on the block but bidding has not opened yet (managers still arriving). */
  lotOpening?: { waiting: boolean; startsAt: string | null } | null;
}

export interface PlaceBidInput {
  roomId: string;
  lotId: string;
  teamId: string;
  userId: string;
  amount: number;
  /** Only checks that the bid would be accepted now: nothing is written and the lot is not locked. */
  dryRun?: boolean;
}

export interface PlaceBidResult {
  success: boolean;
  bid?: BidItem;
  currentPrice?: number;
  currentWinningTeamId?: string;
  currentWinningTeamName?: string;
  timerEndsAt?: string;
  extended?: boolean;
  error?: string;
}
