import { prisma } from '@/lib/prisma';
import { TradeStatus, TradingWindowStatus } from '@prisma/client';
import {
  CreateTradeProposalInput,
  TradeOfferDto,
  TradePlayerItem,
  TradeComparisonSummary,
  TradeOfferVersionDto,
} from './types';
import {
  validateTradeCreation,
  TradeValidationError,
  TradeAuthorizationError,
  assertTradingOpen,
  lockOpenTradingWindow,
} from './trade-validation.service';
import { resolveRoom } from '@/modules/chat/room-chat.service';

export function mapPlayerToTradeItem(player: any, purchasePrice = 0): TradePlayerItem {
  return {
    id: player.id,
    name: player.name,
    primaryPosition: player.primaryPosition,
    secondaryPosition: player.secondaryPosition,
    purchasePrice,
    photoUrl: player.photoUrl,
    nationality: player.nationality,
  };
}

export function buildComparison(
  senderTeam: { id: string; name: string; captainId: string },
  receiverTeam: { id: string; name: string; captainId: string },
  offeredPlayers: TradePlayerItem[],
  requestedPlayers: TradePlayerItem[]
): TradeComparisonSummary {
  return {
    senderSide: {
      teamId: senderTeam.id,
      teamName: senderTeam.name,
      captainId: senderTeam.captainId,
      players: offeredPlayers,
      playerCount: offeredPlayers.length,
    },
    receiverSide: {
      teamId: receiverTeam.id,
      teamName: receiverTeam.name,
      captainId: receiverTeam.captainId,
      players: requestedPlayers,
      playerCount: requestedPlayers.length,
    },
  };
}

/**
 * Creates a formal trade proposal.
 * Generates initial TradeOffer and immutable Version 1.
 */
export async function createTradeProposal(
  userId: string,
  roomCodeOrId: string,
  senderTeamId: string,
  input: CreateTradeProposalInput
): Promise<TradeOfferDto> {
  const room = await resolveRoom(roomCodeOrId);

  await validateTradeCreation(
    userId,
    room.id,
    senderTeamId,
    input.receiverTeamId,
    input.offeredPlayerIds,
    input.requestedPlayerIds
  );

  const now = new Date();

  // Fetch window expiration to anchor offer expiration
  const window = await prisma.tradingWindow.findUnique({ where: { roomId: room.id } });
  const expiresAt = window?.closesAt || new Date(now.getTime() + 15 * 60 * 1000);

  // Execute offer & version creation atomically
  const offer = await prisma.$transaction(async (tx) => {
    await lockOpenTradingWindow(tx, room.id);
    const newOffer = await tx.tradeOffer.create({
      data: {
        roomId: room.id,
        senderTeamId,
        receiverTeamId: input.receiverTeamId,
        status: TradeStatus.PENDING,
        currentVersionNumber: 1,
        proposingTeamId: senderTeamId,
        senderAccepted: true, // Proposer implicitly agrees to their own proposal
        receiverAccepted: false,
        message: input.message?.trim() || null,
        expiresAt,
      },
    });

    const version1 = await tx.tradeOfferVersion.create({
      data: {
        tradeOfferId: newOffer.id,
        versionNumber: 1,
        proposingTeamId: senderTeamId,
        message: input.message?.trim() || null,
        senderAccepted: true,
        receiverAccepted: false,
      },
    });

    // Create traded player items for version 1
    const playerCreations = [
      ...input.offeredPlayerIds.map((pId) => ({
        tradeOfferId: newOffer.id,
        versionId: version1.id,
        playerId: pId,
        fromTeamId: senderTeamId,
        toTeamId: input.receiverTeamId,
      })),
      ...input.requestedPlayerIds.map((pId) => ({
        tradeOfferId: newOffer.id,
        versionId: version1.id,
        playerId: pId,
        fromTeamId: input.receiverTeamId,
        toTeamId: senderTeamId,
      })),
    ];

    await tx.tradeOfferPlayer.createMany({
      data: playerCreations,
    });

    return newOffer;
  });

  return getTradeOfferById(userId, offer.id);
}

/**
 * Retrieves a detailed trade proposal by ID with comparison analysis.
 */
export async function getTradeOfferById(userId: string, tradeOfferId: string): Promise<TradeOfferDto> {
  const offer = await prisma.tradeOffer.findUnique({
    where: { id: tradeOfferId },
    include: {
      senderTeam: { include: { members: true } },
      receiverTeam: { include: { members: true } },
      versions: {
        orderBy: { versionNumber: 'desc' },
        include: {
          proposingTeam: true,
          players: {
            include: { player: true },
          },
        },
      },
      room: { include: { tradingWindow: true } },
    },
  });

  if (!offer) {
    throw new TradeValidationError(`Trade offer "${tradeOfferId}" not found`);
  }

  // Check room membership
  const membership = await prisma.roomMembership.findUnique({
    where: { roomId_userId: { roomId: offer.roomId, userId } },
  });

  if (!membership) {
    throw new TradeAuthorizationError('Unauthorized: You are not a participant in this room');
  }

  // Get current version items
  const currentVersion = offer.versions.find((v) => v.versionNumber === offer.currentVersionNumber) || offer.versions[0];

  const offeredPlayers = currentVersion.players
    .filter((p) => p.fromTeamId === offer.senderTeamId)
    .map((p) => mapPlayerToTradeItem(p.player));

  const requestedPlayers = currentVersion.players
    .filter((p) => p.fromTeamId === offer.receiverTeamId)
    .map((p) => mapPlayerToTradeItem(p.player));

  const comparison = buildComparison(offer.senderTeam, offer.receiverTeam, offeredPlayers, requestedPlayers);

  // Map versions history
  const versionsDto: TradeOfferVersionDto[] = offer.versions.map((v) => ({
    id: v.id,
    versionNumber: v.versionNumber,
    proposingTeamId: v.proposingTeamId,
    proposingTeamName: v.proposingTeam.name,
    message: v.message,
    senderAccepted: v.senderAccepted,
    receiverAccepted: v.receiverAccepted,
    offeredPlayers: v.players
      .filter((p) => p.fromTeamId === offer.senderTeamId)
      .map((p) => mapPlayerToTradeItem(p.player)),
    requestedPlayers: v.players
      .filter((p) => p.fromTeamId === offer.receiverTeamId)
      .map((p) => mapPlayerToTradeItem(p.player)),
    createdAt: v.createdAt.toISOString(),
  }));

  const isSenderMember = offer.senderTeam.captainId === userId || offer.senderTeam.members.some((m) => m.userId === userId);
  const isReceiverMember = offer.receiverTeam.captainId === userId || offer.receiverTeam.members.some((m) => m.userId === userId);
  const isProposer = offer.proposingTeamId === (isSenderMember ? offer.senderTeamId : isReceiverMember ? offer.receiverTeamId : '');

  const isOpen = offer.room.tradingWindow?.status === TradingWindowStatus.OPEN;
  const isPending = offer.status === TradeStatus.PENDING || offer.status === TradeStatus.COUNTERED;

  return {
    id: offer.id,
    roomId: offer.roomId,
    senderTeamId: offer.senderTeamId,
    senderTeamName: offer.senderTeam.name,
    receiverTeamId: offer.receiverTeamId,
    receiverTeamName: offer.receiverTeam.name,
    status: offer.status,
    currentVersionNumber: offer.currentVersionNumber,
    proposingTeamId: offer.proposingTeamId,
    proposingTeamName: currentVersion.proposingTeam.name,
    senderAccepted: offer.senderAccepted,
    receiverAccepted: offer.receiverAccepted,
    message: offer.message,
    expiresAt: offer.expiresAt ? offer.expiresAt.toISOString() : null,
    createdAt: offer.createdAt.toISOString(),
    updatedAt: offer.updatedAt.toISOString(),
    completedAt: offer.completedAt ? offer.completedAt.toISOString() : null,
    comparison,
    versions: versionsDto,
    canAccept: isOpen && isPending && (isSenderMember ? !offer.senderAccepted : isReceiverMember ? !offer.receiverAccepted : false),
    canCounter: isOpen && isPending && (isSenderMember || isReceiverMember) && !isProposer,
    canReject: isOpen && isPending && (isSenderMember || isReceiverMember) && !isProposer,
    canWithdraw: isOpen && isPending && (isSenderMember || isReceiverMember) && isProposer,
  };
}

/**
 * Retrieves all trade offers in a room, optionally filtered.
 */
export async function getRoomTradeOffers(
  userId: string,
  roomCodeOrId: string,
  filter?: 'active' | 'completed' | 'all'
): Promise<TradeOfferDto[]> {
  const room = await resolveRoom(roomCodeOrId);

  // Check room membership
  const membership = await prisma.roomMembership.findUnique({
    where: { roomId_userId: { roomId: room.id, userId } },
  });

  if (!membership) {
    throw new TradeAuthorizationError('Unauthorized: You are not a member of this room');
  }

  const whereClause: any = { roomId: room.id };
  if (filter === 'active') {
    whereClause.status = { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] };
  } else if (filter === 'completed') {
    whereClause.status = TradeStatus.EXECUTED;
  }

  const offers = await prisma.tradeOffer.findMany({
    where: whereClause,
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });

  return Promise.all(offers.map((o) => getTradeOfferById(userId, o.id)));
}

/**
 * Withdraws a trade proposal (Proposer only).
 */
export async function withdrawTradeOffer(userId: string, tradeOfferId: string): Promise<TradeOfferDto> {
  const offer = await prisma.tradeOffer.findUnique({
    where: { id: tradeOfferId },
    include: {
      senderTeam: { include: { members: true } },
      receiverTeam: { include: { members: true } },
    },
  });

  if (!offer) {
    throw new TradeValidationError('Trade offer not found');
  }

  if (offer.status !== TradeStatus.PENDING && offer.status !== TradeStatus.COUNTERED) {
    throw new TradeValidationError(`Cannot withdraw trade offer with status "${offer.status}"`);
  }

  // Must be a member of the currently proposing team
  const proposingTeam = offer.proposingTeamId === offer.senderTeamId ? offer.senderTeam : offer.receiverTeam;
  const isAuthorized = proposingTeam.captainId === userId || proposingTeam.members.some((m) => m.userId === userId);

  if (!isAuthorized) {
    throw new TradeAuthorizationError('Unauthorized: Only the proposing team can withdraw this offer');
  }

  await assertTradingOpen(offer.roomId);
  await prisma.$transaction(async (tx) => {
    await lockOpenTradingWindow(tx, offer.roomId);
    await tx.tradeOffer.update({
      where: { id: tradeOfferId },
      data: {
        status: TradeStatus.WITHDRAWN,
      },
    });
  });

  return getTradeOfferById(userId, tradeOfferId);
}

/**
 * Rejects a trade proposal (Target team only).
 */
export async function rejectTradeOffer(userId: string, tradeOfferId: string): Promise<TradeOfferDto> {
  const offer = await prisma.tradeOffer.findUnique({
    where: { id: tradeOfferId },
    include: {
      senderTeam: { include: { members: true } },
      receiverTeam: { include: { members: true } },
    },
  });

  if (!offer) {
    throw new TradeValidationError('Trade offer not found');
  }

  if (offer.status !== TradeStatus.PENDING && offer.status !== TradeStatus.COUNTERED) {
    throw new TradeValidationError(`Cannot reject trade offer with status "${offer.status}"`);
  }

  // Must be a member of the non-proposing (receiving) team
  const targetTeam = offer.proposingTeamId === offer.senderTeamId ? offer.receiverTeam : offer.senderTeam;
  const isAuthorized = targetTeam.captainId === userId || targetTeam.members.some((m) => m.userId === userId);

  if (!isAuthorized) {
    throw new TradeAuthorizationError('Unauthorized: Only the receiving team can reject this offer');
  }

  await assertTradingOpen(offer.roomId);
  await prisma.$transaction(async (tx) => {
    await lockOpenTradingWindow(tx, offer.roomId);
    await tx.tradeOffer.update({
      where: { id: tradeOfferId },
      data: {
        status: TradeStatus.REJECTED,
      },
    });
  });

  return getTradeOfferById(userId, tradeOfferId);
}
