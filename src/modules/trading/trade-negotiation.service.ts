import { prisma } from '@/lib/prisma';
import { TradeStatus, TradingWindowStatus, LineupStatus } from '@prisma/client';
import { CreateCounterOfferInput, TradeOfferDto } from './types';
import { getTradeOfferById } from './trade-offer.service';
import {
  TradeValidationError,
  TradeAuthorizationError,
  assertSquadRulesAfterTrade,
  assertTradingOpen,
  lockOpenTradingWindow,
} from './trade-validation.service';

/**
 * Creates an immutable counteroffer version for a trade proposal.
 * Invalidates previous acceptances and swaps proposing roles.
 */
export async function createCounterOffer(
  userId: string,
  tradeOfferId: string,
  input: CreateCounterOfferInput
): Promise<TradeOfferDto> {
  const offer = await prisma.tradeOffer.findUnique({
    where: { id: tradeOfferId },
    include: {
      senderTeam: {
        include: {
          squad: { include: { player: true } },
          finalLineup: true,
          members: true,
        },
      },
      receiverTeam: {
        include: {
          squad: { include: { player: true } },
          finalLineup: true,
          members: true,
        },
      },
      room: { include: { settings: true, tradingWindow: true } },
    },
  });

  if (!offer) {
    throw new TradeValidationError('Trade offer not found');
  }

  // 1. Status check
  if (offer.status !== TradeStatus.PENDING && offer.status !== TradeStatus.COUNTERED) {
    throw new TradeValidationError(`Cannot counteroffer a trade with status "${offer.status}"`);
  }

  // 2. Trading window check
  await assertTradingOpen(offer.roomId);

  // 3. Identify counter-proposing team (must be the side that did NOT make the last proposal)
  const isSender = offer.senderTeam.captainId === userId || offer.senderTeam.members.some((m) => m.userId === userId);
  const isReceiver = offer.receiverTeam.captainId === userId || offer.receiverTeam.members.some((m) => m.userId === userId);

  if (!isSender && !isReceiver) {
    throw new TradeAuthorizationError('Unauthorized: You are not a member of either franchise in this negotiation');
  }

  const counterTeamId = isSender ? offer.senderTeamId : offer.receiverTeamId;
  const opposingTeamId = isSender ? offer.receiverTeamId : offer.senderTeamId;

  if (counterTeamId === offer.proposingTeamId) {
    throw new TradeValidationError('You cannot counteroffer your own proposal; modify your offer or await response');
  }

  const counterTeam = isSender ? offer.senderTeam : offer.receiverTeam;
  const opposingTeam = isSender ? offer.receiverTeam : offer.senderTeam;

  // 4. Validate player selections
  const { offeredPlayerIds, requestedPlayerIds } = input;
  if (!offeredPlayerIds || offeredPlayerIds.length === 0) {
    throw new TradeValidationError('Counteroffer must offer at least one player');
  }
  if (!requestedPlayerIds || requestedPlayerIds.length === 0) {
    throw new TradeValidationError('Counteroffer must request at least one player');
  }

  const allIds = [...offeredPlayerIds, ...requestedPlayerIds];
  if (new Set(allIds).size !== allIds.length) {
    throw new TradeValidationError('Duplicate players cannot be included in counteroffer');
  }

  // A counteroffer must change the terms of the latest version (agreeing to them is accepting).
  const currentTerms = await prisma.tradeOfferPlayer.findMany({
    where: { tradeOfferId, version: { versionNumber: offer.currentVersionNumber } },
    select: { playerId: true, fromTeamId: true },
  });
  const counterTerms = new Set([
    ...offeredPlayerIds.map((id) => `${counterTeamId}:${id}`),
    ...requestedPlayerIds.map((id) => `${opposingTeamId}:${id}`),
  ]);
  if (
    currentTerms.length === counterTerms.size &&
    currentTerms.every((p) => counterTerms.has(`${p.fromTeamId}:${p.playerId}`))
  ) {
    throw new TradeValidationError('A counteroffer must change the terms. To agree to them, accept the offer.');
  }

  // 5. Verify ownership
  const counterOwned = new Set(counterTeam.squad.map((s) => s.playerId));
  const opposingOwned = new Set(opposingTeam.squad.map((s) => s.playerId));

  for (const id of offeredPlayerIds) {
    if (!counterOwned.has(id)) {
      throw new TradeValidationError(`Your team does not own offered player ${id}`);
    }
  }
  for (const id of requestedPlayerIds) {
    if (!opposingOwned.has(id)) {
      throw new TradeValidationError(`Opposing team does not own requested player ${id}`);
    }
  }

  // 6. Locked lineup check
  if (counterTeam.finalLineup?.status === LineupStatus.LOCKED || opposingTeam.finalLineup?.status === LineupStatus.LOCKED) {
    throw new TradeValidationError('Cannot trade players while a final lineup is locked');
  }

  // 7-8. Squad size and goalkeeper rules: the same rules as proposals and execution
  // (a short or keeper-less squad may still counter with a swap that does not make it worse).
  assertSquadRulesAfterTrade({
    senderSquad: counterTeam.squad,
    receiverSquad: opposingTeam.squad,
    senderOutIds: offeredPlayerIds,
    receiverOutIds: requestedPlayerIds,
    minPlayers: offer.room.settings?.minPlayers ?? 11,
    maxPlayers: offer.room.settings?.maxPlayers ?? 18,
  });

  // 9. Atomic Version increment & creation
  const nextVersionNumber = offer.currentVersionNumber + 1;
  const isCounterSender = counterTeamId === offer.senderTeamId;

  await prisma.$transaction(async (tx) => {
    await lockOpenTradingWindow(tx, offer.roomId);
    // Invalidate previous acceptances & update offer to COUNTERED
    await tx.tradeOffer.update({
      where: { id: tradeOfferId },
      data: {
        status: TradeStatus.COUNTERED,
        currentVersionNumber: nextVersionNumber,
        proposingTeamId: counterTeamId,
        senderAccepted: isCounterSender,
        receiverAccepted: !isCounterSender,
        message: input.message?.trim() || null,
      },
    });

    const newVersion = await tx.tradeOfferVersion.create({
      data: {
        tradeOfferId,
        versionNumber: nextVersionNumber,
        proposingTeamId: counterTeamId,
        message: input.message?.trim() || null,
        senderAccepted: isCounterSender,
        receiverAccepted: !isCounterSender,
      },
    });

    // Create player mappings for this version
    // Always map from sender perspective: what sender gives vs what receiver gives
    const senderGives = isCounterSender ? offeredPlayerIds : requestedPlayerIds;
    const receiverGives = isCounterSender ? requestedPlayerIds : offeredPlayerIds;

    const playerRecords = [
      ...senderGives.map((pId) => ({
        tradeOfferId,
        versionId: newVersion.id,
        playerId: pId,
        fromTeamId: offer.senderTeamId,
        toTeamId: offer.receiverTeamId,
      })),
      ...receiverGives.map((pId) => ({
        tradeOfferId,
        versionId: newVersion.id,
        playerId: pId,
        fromTeamId: offer.receiverTeamId,
        toTeamId: offer.senderTeamId,
      })),
    ];

    await tx.tradeOfferPlayer.createMany({
      data: playerRecords,
    });
  });

  return getTradeOfferById(userId, tradeOfferId);
}
