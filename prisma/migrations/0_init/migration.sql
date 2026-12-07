-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "RoomVisibility" AS ENUM ('PUBLIC', 'PRIVATE');

-- CreateEnum
CREATE TYPE "RoomStatus" AS ENUM ('WAITING', 'REGISTRATION_CLOSED', 'AUCTION_READY', 'AUCTION_ACTIVE', 'TRADING', 'TOURNAMENT', 'COMPLETED');

-- CreateEnum
CREATE TYPE "RoomMemberRole" AS ENUM ('ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "TeamMemberRole" AS ENUM ('CAPTAIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "PlayerCategory" AS ENUM ('LEGEND', 'STAR', 'ESTABLISHED', 'EMERGING', 'AVERAGE', 'LOWER');

-- CreateEnum
CREATE TYPE "PlayerPosition" AS ENUM ('GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST');

-- CreateEnum
CREATE TYPE "CareerStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "AuctionPlayerStatus" AS ENUM ('AVAILABLE', 'SCHEDULED', 'CURRENT', 'SOLD', 'UNSOLD', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "AuctionStatus" AS ENUM ('READY', 'ROUND_ACTIVE', 'LOT_ACTIVE', 'LOT_SOLD', 'LOT_UNSOLD', 'ROUND_COMPLETED', 'AUCTION_PAUSED', 'AUCTION_COMPLETED');

-- CreateEnum
CREATE TYPE "AuctionMode" AS ENUM ('RUSH', 'FINANCIAL_STRATEGY');

-- CreateEnum
CREATE TYPE "AuctionEventType" AS ENUM ('AUCTION_INITIALIZED', 'AUCTION_STARTED', 'ROUND_STARTED', 'LOT_PRESENTED', 'BID_ACCEPTED', 'BID_REJECTED', 'COUNTDOWN_EXTENDED', 'PLAYER_SOLD', 'PLAYER_UNSOLD', 'AUCTION_PAUSED', 'AUCTION_RESUMED', 'ROUND_COMPLETED', 'AUCTION_COMPLETED');

-- CreateEnum
CREATE TYPE "RoundStatus" AS ENUM ('PENDING', 'ACTIVE', 'COMPLETED');

-- CreateEnum
CREATE TYPE "LotStatus" AS ENUM ('UPCOMING', 'IN_AUCTION', 'SOLD', 'UNSOLD');

-- CreateEnum
CREATE TYPE "AcquisitionType" AS ENUM ('AUCTION', 'TRADE');

-- CreateEnum
CREATE TYPE "TradeStatus" AS ENUM ('PENDING', 'COUNTERED', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CANCELLED', 'EXPIRED', 'EXECUTED');

-- CreateEnum
CREATE TYPE "TradingWindowStatus" AS ENUM ('NOT_STARTED', 'OPEN', 'PAUSED', 'CLOSED');

-- CreateEnum
CREATE TYPE "Formation" AS ENUM ('F_433', 'F_442', 'F_4231', 'F_4141', 'F_4321', 'F_352', 'F_343', 'F_3421', 'F_3412', 'F_532', 'F_541', 'F_523');

-- CreateEnum
CREATE TYPE "LineupStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'LOCKED');

-- CreateEnum
CREATE TYPE "TournamentFormat" AS ENUM ('LEAGUE', 'KNOCKOUT', 'LEAGUE_PLAYOFF');

-- CreateEnum
CREATE TYPE "TournamentStatus" AS ENUM ('NOT_STARTED', 'READY', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('SCHEDULED', 'SIMULATED');

-- CreateEnum
CREATE TYPE "MatchEventType" AS ENUM ('GOAL', 'ASSIST', 'YELLOW_CARD', 'RED_CARD', 'SAVE', 'PENALTY_GOAL', 'PENALTY_MISS');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "bio" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Room" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "adminId" TEXT NOT NULL,
    "visibility" "RoomVisibility" NOT NULL DEFAULT 'PUBLIC',
    "status" "RoomStatus" NOT NULL DEFAULT 'WAITING',
    "maxTeams" INTEGER NOT NULL DEFAULT 8,
    "currentRound" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomSettings" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "initialPurse" DOUBLE PRECISION NOT NULL DEFAULT 100.0,
    "squadSize" INTEGER NOT NULL DEFAULT 15,
    "minPlayers" INTEGER NOT NULL DEFAULT 11,
    "maxPlayers" INTEGER NOT NULL DEFAULT 18,
    "maxTeams" INTEGER NOT NULL DEFAULT 8,
    "maxMembersPerTeam" INTEGER NOT NULL DEFAULT 1,
    "playersPerRound" INTEGER NOT NULL DEFAULT 7,
    "roundComposition" JSONB,
    "categoryWeights" JSONB,
    "baseCountdownSeconds" INTEGER NOT NULL DEFAULT 30,
    "bidIncrement" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "antiSnipingSeconds" INTEGER NOT NULL DEFAULT 5,
    "antiSnipingExtensionSeconds" INTEGER NOT NULL DEFAULT 10,
    "allowUnsoldReturn" BOOLEAN NOT NULL DEFAULT true,
    "tradingDurationMinutes" INTEGER NOT NULL DEFAULT 15,
    "tournamentFormat" "TournamentFormat" NOT NULL DEFAULT 'LEAGUE_PLAYOFF',
    "randomSeed" TEXT,
    "isPoolLocked" BOOLEAN NOT NULL DEFAULT false,
    "auctionMode" "AuctionMode",

    CONSTRAINT "RoomSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomMembership" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "RoomMemberRole" NOT NULL DEFAULT 'MEMBER',
    "lastReadChatAt" TIMESTAMP(3),
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoomMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "badge" TEXT,
    "purse" DOUBLE PRECISION NOT NULL,
    "initialPurse" DOUBLE PRECISION NOT NULL DEFAULT 100.0,
    "captainId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamMember" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "TeamMemberRole" NOT NULL DEFAULT 'MEMBER',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Player" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "photoUrl" TEXT,
    "primaryPosition" "PlayerPosition" NOT NULL,
    "secondaryPosition" "PlayerPosition",
    "nationality" TEXT NOT NULL,
    "age" INTEGER NOT NULL,
    "activeYears" TEXT,
    "careerStatus" "CareerStatus" NOT NULL DEFAULT 'ACTIVE',
    "previousClubs" JSONB,
    "bio" TEXT,
    "basePrice" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "overallRating" INTEGER NOT NULL DEFAULT 75,
    "performanceCategory" "PlayerCategory" NOT NULL DEFAULT 'ESTABLISHED',
    "pace" INTEGER NOT NULL DEFAULT 70,
    "shooting" INTEGER NOT NULL DEFAULT 70,
    "passing" INTEGER NOT NULL DEFAULT 70,
    "dribbling" INTEGER NOT NULL DEFAULT 70,
    "defending" INTEGER NOT NULL DEFAULT 70,
    "physical" INTEGER NOT NULL DEFAULT 70,
    "goalkeeperRating" INTEGER NOT NULL DEFAULT 10,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuctionRound" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "status" "RoundStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuctionRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuctionLot" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "lotOrder" INTEGER NOT NULL,
    "status" "LotStatus" NOT NULL DEFAULT 'UPCOMING',
    "basePrice" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "currentPrice" DOUBLE PRECISION NOT NULL,
    "currentWinningTeamId" TEXT,
    "soldToTeamId" TEXT,
    "soldPrice" DOUBLE PRECISION,
    "timerEndsAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "isReintroduced" BOOLEAN NOT NULL DEFAULT false,
    "appearanceCount" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "AuctionLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bid" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Bid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerPurchase" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "purchasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomAuctionPlayer" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "selectionOrder" INTEGER NOT NULL,
    "assignedRound" INTEGER NOT NULL DEFAULT 1,
    "status" "AuctionPlayerStatus" NOT NULL DEFAULT 'SCHEDULED',
    "isEligibleForReintroduction" BOOLEAN NOT NULL DEFAULT true,
    "basePriceSnapshot" DOUBLE PRECISION NOT NULL,
    "playerSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoomAuctionPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Squad" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "purchasePrice" DOUBLE PRECISION NOT NULL,
    "acquiredVia" "AcquisitionType" NOT NULL DEFAULT 'AUCTION',
    "acquiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Squad_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradingWindow" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "status" "TradingWindowStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "durationMinutes" INTEGER NOT NULL DEFAULT 15,
    "openedAt" TIMESTAMP(3),
    "closesAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "remainingSeconds" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TradingWindow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeOffer" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "senderTeamId" TEXT NOT NULL,
    "receiverTeamId" TEXT NOT NULL,
    "status" "TradeStatus" NOT NULL DEFAULT 'PENDING',
    "currentVersionNumber" INTEGER NOT NULL DEFAULT 1,
    "proposingTeamId" TEXT NOT NULL,
    "senderAccepted" BOOLEAN NOT NULL DEFAULT false,
    "receiverAccepted" BOOLEAN NOT NULL DEFAULT false,
    "message" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "TradeOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeOfferVersion" (
    "id" TEXT NOT NULL,
    "tradeOfferId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "proposingTeamId" TEXT NOT NULL,
    "message" TEXT,
    "senderAccepted" BOOLEAN NOT NULL DEFAULT false,
    "receiverAccepted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TradeOfferVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeOfferPlayer" (
    "id" TEXT NOT NULL,
    "tradeOfferId" TEXT NOT NULL,
    "versionId" TEXT,
    "playerId" TEXT NOT NULL,
    "fromTeamId" TEXT NOT NULL,
    "toTeamId" TEXT NOT NULL,

    CONSTRAINT "TradeOfferPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeTransaction" (
    "id" TEXT NOT NULL,
    "tradeOfferId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "team1Id" TEXT NOT NULL,
    "team2Id" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "summary" JSONB,

    CONSTRAINT "TradeTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradePlayerTransfer" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "fromTeamId" TEXT NOT NULL,
    "toTeamId" TEXT NOT NULL,

    CONSTRAINT "TradePlayerTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomMessage" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoomMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectConversation" (
    "id" TEXT NOT NULL,
    "user1Id" TEXT NOT NULL,
    "user2Id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DirectConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DirectMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinalLineup" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "formation" "Formation" NOT NULL DEFAULT 'F_433',
    "status" "LineupStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "isValid" BOOLEAN NOT NULL DEFAULT false,
    "averageRating" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "goalkeeperRating" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "defensiveRating" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "midfieldRating" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "attackingRating" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinalLineup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinalLineupPlayer" (
    "id" TEXT NOT NULL,
    "lineupId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "assignedPosition" "PlayerPosition" NOT NULL,
    "pitchCoordinateX" DOUBLE PRECISION NOT NULL,
    "pitchCoordinateY" DOUBLE PRECISION NOT NULL,
    "isGoalkeeper" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "FinalLineupPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tournament" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "format" "TournamentFormat" NOT NULL DEFAULT 'LEAGUE_PLAYOFF',
    "status" "TournamentStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "championTeamId" TEXT,
    "currentRound" INTEGER NOT NULL DEFAULT 1,
    "totalRounds" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tournament_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "matchOrder" INTEGER NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'LEAGUE',
    "homeTeamId" TEXT NOT NULL,
    "awayTeamId" TEXT NOT NULL,
    "homeScore" INTEGER NOT NULL DEFAULT 0,
    "awayScore" INTEGER NOT NULL DEFAULT 0,
    "homePenaltyScore" INTEGER,
    "awayPenaltyScore" INTEGER,
    "status" "MatchStatus" NOT NULL DEFAULT 'SCHEDULED',
    "seed" TEXT,
    "reportText" TEXT,
    "mvpPlayerId" TEXT,
    "simulatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchEvent" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "minute" INTEGER NOT NULL,
    "eventType" "MatchEventType" NOT NULL,
    "teamId" TEXT NOT NULL,
    "playerId" TEXT,
    "assistPlayerId" TEXT,
    "description" TEXT NOT NULL,

    CONSTRAINT "MatchEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchStatistics" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "homePossession" INTEGER NOT NULL DEFAULT 50,
    "awayPossession" INTEGER NOT NULL DEFAULT 50,
    "homeShots" INTEGER NOT NULL DEFAULT 0,
    "awayShots" INTEGER NOT NULL DEFAULT 0,
    "homeShotsOnTarget" INTEGER NOT NULL DEFAULT 0,
    "awayShotsOnTarget" INTEGER NOT NULL DEFAULT 0,
    "homeFouls" INTEGER NOT NULL DEFAULT 0,
    "awayFouls" INTEGER NOT NULL DEFAULT 0,
    "homeCorners" INTEGER NOT NULL DEFAULT 0,
    "awayCorners" INTEGER NOT NULL DEFAULT 0,
    "homeOffsides" INTEGER NOT NULL DEFAULT 0,
    "awayOffsides" INTEGER NOT NULL DEFAULT 0,
    "homeYellowCards" INTEGER NOT NULL DEFAULT 0,
    "awayYellowCards" INTEGER NOT NULL DEFAULT 0,
    "homeRedCards" INTEGER NOT NULL DEFAULT 0,
    "awayRedCards" INTEGER NOT NULL DEFAULT 0,
    "homeSaves" INTEGER NOT NULL DEFAULT 0,
    "awaySaves" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MatchStatistics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Auction" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "status" "AuctionStatus" NOT NULL DEFAULT 'READY',
    "currentRoundNumber" INTEGER NOT NULL DEFAULT 1,
    "currentLotId" TEXT,
    "currentLotOrder" INTEGER NOT NULL DEFAULT 1,
    "currentHighestBid" DOUBLE PRECISION,
    "currentHighestTeamId" TEXT,
    "currentHighestBidderId" TEXT,
    "timerEndsAt" TIMESTAMP(3),
    "isPaused" BOOLEAN NOT NULL DEFAULT false,
    "pausedAt" TIMESTAMP(3),
    "remainingSeconds" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Auction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuctionEvent" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT,
    "roomId" TEXT NOT NULL,
    "type" "AuctionEventType" NOT NULL,
    "playerId" TEXT,
    "teamId" TEXT,
    "userId" TEXT,
    "amount" DOUBLE PRECISION,
    "details" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuctionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamPurseTransaction" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "balanceAfter" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "referenceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamPurseTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE INDEX "User_email_idx" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_username_idx" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_token_idx" ON "Session"("token");

-- CreateIndex
CREATE UNIQUE INDEX "Room_code_key" ON "Room"("code");

-- CreateIndex
CREATE INDEX "Room_adminId_idx" ON "Room"("adminId");

-- CreateIndex
CREATE INDEX "Room_visibility_idx" ON "Room"("visibility");

-- CreateIndex
CREATE INDEX "Room_status_idx" ON "Room"("status");

-- CreateIndex
CREATE UNIQUE INDEX "RoomSettings_roomId_key" ON "RoomSettings"("roomId");

-- CreateIndex
CREATE INDEX "RoomMembership_roomId_idx" ON "RoomMembership"("roomId");

-- CreateIndex
CREATE INDEX "RoomMembership_userId_idx" ON "RoomMembership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "RoomMembership_roomId_userId_key" ON "RoomMembership"("roomId", "userId");

-- CreateIndex
CREATE INDEX "Team_roomId_idx" ON "Team"("roomId");

-- CreateIndex
CREATE INDEX "Team_captainId_idx" ON "Team"("captainId");

-- CreateIndex
CREATE UNIQUE INDEX "Team_roomId_name_key" ON "Team"("roomId", "name");

-- CreateIndex
CREATE INDEX "TeamMember_teamId_idx" ON "TeamMember"("teamId");

-- CreateIndex
CREATE INDEX "TeamMember_userId_idx" ON "TeamMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_teamId_userId_key" ON "TeamMember"("teamId", "userId");

-- CreateIndex
CREATE INDEX "Player_primaryPosition_idx" ON "Player"("primaryPosition");

-- CreateIndex
CREATE INDEX "Player_performanceCategory_idx" ON "Player"("performanceCategory");

-- CreateIndex
CREATE INDEX "Player_overallRating_idx" ON "Player"("overallRating");

-- CreateIndex
CREATE INDEX "AuctionRound_roomId_idx" ON "AuctionRound"("roomId");

-- CreateIndex
CREATE UNIQUE INDEX "AuctionRound_roomId_roundNumber_key" ON "AuctionRound"("roomId", "roundNumber");

-- CreateIndex
CREATE INDEX "AuctionLot_roundId_idx" ON "AuctionLot"("roundId");

-- CreateIndex
CREATE INDEX "AuctionLot_roomId_idx" ON "AuctionLot"("roomId");

-- CreateIndex
CREATE INDEX "AuctionLot_playerId_idx" ON "AuctionLot"("playerId");

-- CreateIndex
CREATE INDEX "AuctionLot_currentWinningTeamId_idx" ON "AuctionLot"("currentWinningTeamId");

-- CreateIndex
CREATE INDEX "Bid_lotId_idx" ON "Bid"("lotId");

-- CreateIndex
CREATE INDEX "Bid_teamId_idx" ON "Bid"("teamId");

-- CreateIndex
CREATE INDEX "Bid_userId_idx" ON "Bid"("userId");

-- CreateIndex
CREATE INDEX "PlayerPurchase_roomId_idx" ON "PlayerPurchase"("roomId");

-- CreateIndex
CREATE INDEX "PlayerPurchase_teamId_idx" ON "PlayerPurchase"("teamId");

-- CreateIndex
CREATE INDEX "PlayerPurchase_playerId_idx" ON "PlayerPurchase"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerPurchase_roomId_playerId_key" ON "PlayerPurchase"("roomId", "playerId");

-- CreateIndex
CREATE INDEX "RoomAuctionPlayer_roomId_idx" ON "RoomAuctionPlayer"("roomId");

-- CreateIndex
CREATE INDEX "RoomAuctionPlayer_playerId_idx" ON "RoomAuctionPlayer"("playerId");

-- CreateIndex
CREATE INDEX "RoomAuctionPlayer_status_idx" ON "RoomAuctionPlayer"("status");

-- CreateIndex
CREATE INDEX "RoomAuctionPlayer_assignedRound_idx" ON "RoomAuctionPlayer"("assignedRound");

-- CreateIndex
CREATE UNIQUE INDEX "RoomAuctionPlayer_roomId_playerId_key" ON "RoomAuctionPlayer"("roomId", "playerId");

-- CreateIndex
CREATE INDEX "Squad_teamId_idx" ON "Squad"("teamId");

-- CreateIndex
CREATE INDEX "Squad_playerId_idx" ON "Squad"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "Squad_teamId_playerId_key" ON "Squad"("teamId", "playerId");

-- CreateIndex
CREATE UNIQUE INDEX "TradingWindow_roomId_key" ON "TradingWindow"("roomId");

-- CreateIndex
CREATE INDEX "TradingWindow_roomId_idx" ON "TradingWindow"("roomId");

-- CreateIndex
CREATE INDEX "TradingWindow_status_idx" ON "TradingWindow"("status");

-- CreateIndex
CREATE INDEX "TradeOffer_roomId_idx" ON "TradeOffer"("roomId");

-- CreateIndex
CREATE INDEX "TradeOffer_senderTeamId_idx" ON "TradeOffer"("senderTeamId");

-- CreateIndex
CREATE INDEX "TradeOffer_receiverTeamId_idx" ON "TradeOffer"("receiverTeamId");

-- CreateIndex
CREATE INDEX "TradeOffer_status_idx" ON "TradeOffer"("status");

-- CreateIndex
CREATE INDEX "TradeOfferVersion_tradeOfferId_idx" ON "TradeOfferVersion"("tradeOfferId");

-- CreateIndex
CREATE UNIQUE INDEX "TradeOfferVersion_tradeOfferId_versionNumber_key" ON "TradeOfferVersion"("tradeOfferId", "versionNumber");

-- CreateIndex
CREATE INDEX "TradeOfferPlayer_tradeOfferId_idx" ON "TradeOfferPlayer"("tradeOfferId");

-- CreateIndex
CREATE INDEX "TradeOfferPlayer_versionId_idx" ON "TradeOfferPlayer"("versionId");

-- CreateIndex
CREATE INDEX "TradeOfferPlayer_playerId_idx" ON "TradeOfferPlayer"("playerId");

-- CreateIndex
CREATE INDEX "TradeOfferPlayer_fromTeamId_idx" ON "TradeOfferPlayer"("fromTeamId");

-- CreateIndex
CREATE INDEX "TradeOfferPlayer_toTeamId_idx" ON "TradeOfferPlayer"("toTeamId");

-- CreateIndex
CREATE INDEX "TradeTransaction_tradeOfferId_idx" ON "TradeTransaction"("tradeOfferId");

-- CreateIndex
CREATE INDEX "TradeTransaction_roomId_idx" ON "TradeTransaction"("roomId");

-- CreateIndex
CREATE INDEX "TradeTransaction_team1Id_idx" ON "TradeTransaction"("team1Id");

-- CreateIndex
CREATE INDEX "TradeTransaction_team2Id_idx" ON "TradeTransaction"("team2Id");

-- CreateIndex
CREATE INDEX "TradeTransaction_executedAt_idx" ON "TradeTransaction"("executedAt");

-- CreateIndex
CREATE INDEX "TradePlayerTransfer_transactionId_idx" ON "TradePlayerTransfer"("transactionId");

-- CreateIndex
CREATE INDEX "TradePlayerTransfer_playerId_idx" ON "TradePlayerTransfer"("playerId");

-- CreateIndex
CREATE INDEX "TradePlayerTransfer_fromTeamId_idx" ON "TradePlayerTransfer"("fromTeamId");

-- CreateIndex
CREATE INDEX "TradePlayerTransfer_toTeamId_idx" ON "TradePlayerTransfer"("toTeamId");

-- CreateIndex
CREATE INDEX "RoomMessage_roomId_idx" ON "RoomMessage"("roomId");

-- CreateIndex
CREATE INDEX "RoomMessage_userId_idx" ON "RoomMessage"("userId");

-- CreateIndex
CREATE INDEX "RoomMessage_roomId_createdAt_idx" ON "RoomMessage"("roomId", "createdAt");

-- CreateIndex
CREATE INDEX "DirectConversation_user1Id_idx" ON "DirectConversation"("user1Id");

-- CreateIndex
CREATE INDEX "DirectConversation_user2Id_idx" ON "DirectConversation"("user2Id");

-- CreateIndex
CREATE INDEX "DirectConversation_updatedAt_idx" ON "DirectConversation"("updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DirectConversation_user1Id_user2Id_key" ON "DirectConversation"("user1Id", "user2Id");

-- CreateIndex
CREATE INDEX "DirectMessage_conversationId_idx" ON "DirectMessage"("conversationId");

-- CreateIndex
CREATE INDEX "DirectMessage_senderId_idx" ON "DirectMessage"("senderId");

-- CreateIndex
CREATE INDEX "DirectMessage_conversationId_createdAt_idx" ON "DirectMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinalLineup_teamId_key" ON "FinalLineup"("teamId");

-- CreateIndex
CREATE INDEX "FinalLineup_roomId_idx" ON "FinalLineup"("roomId");

-- CreateIndex
CREATE INDEX "FinalLineup_teamId_idx" ON "FinalLineup"("teamId");

-- CreateIndex
CREATE INDEX "FinalLineup_status_idx" ON "FinalLineup"("status");

-- CreateIndex
CREATE INDEX "FinalLineupPlayer_lineupId_idx" ON "FinalLineupPlayer"("lineupId");

-- CreateIndex
CREATE INDEX "FinalLineupPlayer_playerId_idx" ON "FinalLineupPlayer"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "FinalLineupPlayer_lineupId_playerId_key" ON "FinalLineupPlayer"("lineupId", "playerId");

-- CreateIndex
CREATE UNIQUE INDEX "FinalLineupPlayer_lineupId_slotId_key" ON "FinalLineupPlayer"("lineupId", "slotId");

-- CreateIndex
CREATE INDEX "Tournament_roomId_idx" ON "Tournament"("roomId");

-- CreateIndex
CREATE INDEX "Tournament_status_idx" ON "Tournament"("status");

-- CreateIndex
CREATE INDEX "Match_tournamentId_idx" ON "Match"("tournamentId");

-- CreateIndex
CREATE INDEX "Match_homeTeamId_idx" ON "Match"("homeTeamId");

-- CreateIndex
CREATE INDEX "Match_awayTeamId_idx" ON "Match"("awayTeamId");

-- CreateIndex
CREATE INDEX "Match_status_idx" ON "Match"("status");

-- CreateIndex
CREATE INDEX "MatchEvent_matchId_idx" ON "MatchEvent"("matchId");

-- CreateIndex
CREATE INDEX "MatchEvent_playerId_idx" ON "MatchEvent"("playerId");

-- CreateIndex
CREATE INDEX "MatchEvent_assistPlayerId_idx" ON "MatchEvent"("assistPlayerId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchStatistics_matchId_key" ON "MatchStatistics"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "Auction_roomId_key" ON "Auction"("roomId");

-- CreateIndex
CREATE INDEX "Auction_roomId_idx" ON "Auction"("roomId");

-- CreateIndex
CREATE INDEX "Auction_status_idx" ON "Auction"("status");

-- CreateIndex
CREATE INDEX "AuctionEvent_roomId_idx" ON "AuctionEvent"("roomId");

-- CreateIndex
CREATE INDEX "AuctionEvent_auctionId_idx" ON "AuctionEvent"("auctionId");

-- CreateIndex
CREATE INDEX "AuctionEvent_type_idx" ON "AuctionEvent"("type");

-- CreateIndex
CREATE INDEX "AuctionEvent_timestamp_idx" ON "AuctionEvent"("timestamp");

-- CreateIndex
CREATE INDEX "TeamPurseTransaction_teamId_idx" ON "TeamPurseTransaction"("teamId");

-- CreateIndex
CREATE INDEX "TeamPurseTransaction_roomId_idx" ON "TeamPurseTransaction"("roomId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Room" ADD CONSTRAINT "Room_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomSettings" ADD CONSTRAINT "RoomSettings_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomMembership" ADD CONSTRAINT "RoomMembership_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomMembership" ADD CONSTRAINT "RoomMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_captainId_fkey" FOREIGN KEY ("captainId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionRound" ADD CONSTRAINT "AuctionRound_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionLot" ADD CONSTRAINT "AuctionLot_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "AuctionRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionLot" ADD CONSTRAINT "AuctionLot_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionLot" ADD CONSTRAINT "AuctionLot_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionLot" ADD CONSTRAINT "AuctionLot_currentWinningTeamId_fkey" FOREIGN KEY ("currentWinningTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "AuctionLot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerPurchase" ADD CONSTRAINT "PlayerPurchase_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerPurchase" ADD CONSTRAINT "PlayerPurchase_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerPurchase" ADD CONSTRAINT "PlayerPurchase_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomAuctionPlayer" ADD CONSTRAINT "RoomAuctionPlayer_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomAuctionPlayer" ADD CONSTRAINT "RoomAuctionPlayer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Squad" ADD CONSTRAINT "Squad_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Squad" ADD CONSTRAINT "Squad_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradingWindow" ADD CONSTRAINT "TradingWindow_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_senderTeamId_fkey" FOREIGN KEY ("senderTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_receiverTeamId_fkey" FOREIGN KEY ("receiverTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_proposingTeamId_fkey" FOREIGN KEY ("proposingTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferVersion" ADD CONSTRAINT "TradeOfferVersion_tradeOfferId_fkey" FOREIGN KEY ("tradeOfferId") REFERENCES "TradeOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferVersion" ADD CONSTRAINT "TradeOfferVersion_proposingTeamId_fkey" FOREIGN KEY ("proposingTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferPlayer" ADD CONSTRAINT "TradeOfferPlayer_tradeOfferId_fkey" FOREIGN KEY ("tradeOfferId") REFERENCES "TradeOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferPlayer" ADD CONSTRAINT "TradeOfferPlayer_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "TradeOfferVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferPlayer" ADD CONSTRAINT "TradeOfferPlayer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferPlayer" ADD CONSTRAINT "TradeOfferPlayer_fromTeamId_fkey" FOREIGN KEY ("fromTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferPlayer" ADD CONSTRAINT "TradeOfferPlayer_toTeamId_fkey" FOREIGN KEY ("toTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeTransaction" ADD CONSTRAINT "TradeTransaction_tradeOfferId_fkey" FOREIGN KEY ("tradeOfferId") REFERENCES "TradeOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeTransaction" ADD CONSTRAINT "TradeTransaction_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeTransaction" ADD CONSTRAINT "TradeTransaction_team1Id_fkey" FOREIGN KEY ("team1Id") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeTransaction" ADD CONSTRAINT "TradeTransaction_team2Id_fkey" FOREIGN KEY ("team2Id") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradePlayerTransfer" ADD CONSTRAINT "TradePlayerTransfer_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TradeTransaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradePlayerTransfer" ADD CONSTRAINT "TradePlayerTransfer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradePlayerTransfer" ADD CONSTRAINT "TradePlayerTransfer_fromTeamId_fkey" FOREIGN KEY ("fromTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradePlayerTransfer" ADD CONSTRAINT "TradePlayerTransfer_toTeamId_fkey" FOREIGN KEY ("toTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomMessage" ADD CONSTRAINT "RoomMessage_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomMessage" ADD CONSTRAINT "RoomMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectConversation" ADD CONSTRAINT "DirectConversation_user1Id_fkey" FOREIGN KEY ("user1Id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectConversation" ADD CONSTRAINT "DirectConversation_user2Id_fkey" FOREIGN KEY ("user2Id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectMessage" ADD CONSTRAINT "DirectMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "DirectConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectMessage" ADD CONSTRAINT "DirectMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinalLineup" ADD CONSTRAINT "FinalLineup_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinalLineup" ADD CONSTRAINT "FinalLineup_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinalLineupPlayer" ADD CONSTRAINT "FinalLineupPlayer_lineupId_fkey" FOREIGN KEY ("lineupId") REFERENCES "FinalLineup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinalLineupPlayer" ADD CONSTRAINT "FinalLineupPlayer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_championTeamId_fkey" FOREIGN KEY ("championTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_homeTeamId_fkey" FOREIGN KEY ("homeTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_awayTeamId_fkey" FOREIGN KEY ("awayTeamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_mvpPlayerId_fkey" FOREIGN KEY ("mvpPlayerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchEvent" ADD CONSTRAINT "MatchEvent_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchEvent" ADD CONSTRAINT "MatchEvent_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchEvent" ADD CONSTRAINT "MatchEvent_assistPlayerId_fkey" FOREIGN KEY ("assistPlayerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchStatistics" ADD CONSTRAINT "MatchStatistics_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionEvent" ADD CONSTRAINT "AuctionEvent_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "Auction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionEvent" ADD CONSTRAINT "AuctionEvent_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamPurseTransaction" ADD CONSTRAINT "TeamPurseTransaction_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamPurseTransaction" ADD CONSTRAINT "TeamPurseTransaction_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

