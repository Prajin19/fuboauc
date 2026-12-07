import { TradingWindowStatus, TradeStatus, PlayerPosition, PlayerCategory } from '@prisma/client';

export { TradingWindowStatus, TradeStatus };

export interface TradePlayerAttributes {
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  goalkeeperRating: number;
}

export interface TradePlayerItem {
  id: string;
  name: string;
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  overallRating?: number;
  performanceCategory?: PlayerCategory;
  purchasePrice: number;
  photoUrl: string | null;
  nationality?: string;
  attributes?: TradePlayerAttributes;
}

export interface TradeSideSummary {
  teamId: string;
  teamName: string;
  captainId: string;
  players: TradePlayerItem[];
  playerCount: number;
  averageRating?: number;
  combinedRating?: number;
}

export interface TradeComparisonSummary {
  senderSide: TradeSideSummary;
  receiverSide: TradeSideSummary;
}

export interface TradeOfferVersionDto {
  id: string;
  versionNumber: number;
  proposingTeamId: string;
  proposingTeamName: string;
  message: string | null;
  senderAccepted: boolean;
  receiverAccepted: boolean;
  offeredPlayers: TradePlayerItem[];
  requestedPlayers: TradePlayerItem[];
  createdAt: string;
}

export interface TradeOfferDto {
  id: string;
  roomId: string;
  senderTeamId: string;
  senderTeamName: string;
  receiverTeamId: string;
  receiverTeamName: string;
  status: TradeStatus;
  currentVersionNumber: number;
  proposingTeamId: string;
  proposingTeamName: string;
  senderAccepted: boolean;
  receiverAccepted: boolean;
  message: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  comparison: TradeComparisonSummary;
  versions: TradeOfferVersionDto[];
  canAccept: boolean;
  canCounter: boolean;
  canReject: boolean;
  canWithdraw: boolean;
}

export interface TradingWindowSnapshot {
  roomId: string;
  status: TradingWindowStatus;
  durationMinutes: number;
  openedAt: string | null;
  closesAt: string | null;
  remainingSeconds: number;
  isExpired: boolean;
  activeOffersCount: number;
  completedTradesCount: number;
}

export interface CreateTradeProposalInput {
  receiverTeamId: string;
  offeredPlayerIds: string[];
  requestedPlayerIds: string[];
  message?: string;
}

export interface CreateCounterOfferInput {
  offeredPlayerIds: string[];
  requestedPlayerIds: string[];
  message?: string;
}

export interface ExecutedTransferItem {
  playerId: string;
  playerName: string;
  primaryPosition: PlayerPosition;
  fromTeamId: string;
  fromTeamName: string;
  toTeamId: string;
  toTeamName: string;
}

export interface TradeTransactionDto {
  id: string;
  tradeOfferId: string;
  roomId: string;
  team1Id: string;
  team1Name: string;
  team2Id: string;
  team2Name: string;
  versionNumber: number;
  executedAt: string;
  transfers: ExecutedTransferItem[];
}
