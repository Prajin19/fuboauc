import { prisma } from '@/lib/prisma';
import {
  TradeStatus,
  TradingWindowStatus,
  LineupStatus,
  AcquisitionType,
} from '@prisma/client';
import { TradeTransactionDto } from './types';
import { getTradeOfferById } from './trade-offer.service';
import {
  TradeValidationError,
  TradeAuthorizationError,
  TradeExecutionAbortedError,
  assertSquadRulesAfterTrade,
  assertTradingOpen,
  lockOpenTradingWindow,
} from './trade-validation.service';

/**
 * Accepts a specific proposal version.
 * If both teams have accepted the exact same version, executes the atomic transfer.
 */
export async function acceptTradeOffer(
  userId: string,
  tradeOfferId: string,
  versionNumber: number
): Promise<{ offer: any; executed: boolean; transaction?: TradeTransactionDto }> {
  const offer = await prisma.tradeOffer.findUnique({
    where: { id: tradeOfferId },
    include: {
      senderTeam: { include: { members: true } },
      receiverTeam: { include: { members: true } },
      room: { include: { tradingWindow: true } },
    },
  });

  if (!offer) {
    throw new TradeValidationError('Trade offer not found');
  }

  // 1. Check offer status
  if (offer.status !== TradeStatus.PENDING && offer.status !== TradeStatus.COUNTERED) {
    throw new TradeValidationError(`Cannot accept trade offer with status "${offer.status}"`);
  }

  // 2. Verify version match
  if (offer.currentVersionNumber !== versionNumber) {
    throw new TradeValidationError(
      `Cannot accept outdated version ${versionNumber}; current version is ${offer.currentVersionNumber}`
    );
  }

  // 3. Verify trading window is open
  await assertTradingOpen(offer.roomId);

  // 4. Verify participant authorization
  const isSender = offer.senderTeam.captainId === userId || offer.senderTeam.members.some((m) => m.userId === userId);
  const isReceiver = offer.receiverTeam.captainId === userId || offer.receiverTeam.members.some((m) => m.userId === userId);

  if (!isSender && !isReceiver) {
    throw new TradeAuthorizationError('Unauthorized: You are not a member of either franchise in this negotiation');
  }

  // The team that proposed the latest version agreed to it by proposing it: only the other team accepts.
  if ((isSender ? offer.senderTeamId : offer.receiverTeamId) === offer.proposingTeamId) {
    throw new TradeValidationError('You proposed this version of the trade; only the other team can accept it.');
  }

  // Record acceptance for this team only. Each side writes just its own flag so two captains
  // accepting at the same moment cannot overwrite each other's acceptance.
  const ownFlags: { senderAccepted?: boolean; receiverAccepted?: boolean } = {};
  if (isSender) ownFlags.senderAccepted = true;
  if (isReceiver) ownFlags.receiverAccepted = true;

  const acceptedVersion = await prisma.$transaction(async (tx) => {
    await lockOpenTradingWindow(tx, offer.roomId);
    const offerUpdate = await tx.tradeOffer.updateMany({
      where: {
        id: tradeOfferId,
        currentVersionNumber: versionNumber,
        status: { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] },
      },
      data: ownFlags,
    });
    if (offerUpdate.count === 0) {
      throw new TradeValidationError('This trade offer changed before your acceptance was recorded; refresh and try again');
    }
    await tx.tradeOfferVersion.update({
      where: { tradeOfferId_versionNumber: { tradeOfferId, versionNumber } },
      data: ownFlags,
    });
    return tx.tradeOfferVersion.findUniqueOrThrow({
      where: { tradeOfferId_versionNumber: { tradeOfferId, versionNumber } },
      select: { senderAccepted: true, receiverAccepted: true },
    });
  });

  // Both accepted (re-read after our own write, so the later of two simultaneous accepts sees both).
  if (acceptedVersion.senderAccepted && acceptedVersion.receiverAccepted) {
    try {
      const transaction = await executeAtomicTrade(tradeOfferId, versionNumber);
      const updatedOffer = await getTradeOfferById(userId, tradeOfferId);
      return { offer: updatedOffer, executed: true, transaction };
    } catch (err) {
      // The other side's simultaneous accept already executed this trade.
      if (err instanceof TradeAlreadyExecutedError) {
        const updatedOffer = await getTradeOfferById(userId, tradeOfferId);
        return { offer: updatedOffer, executed: true };
      }
      // The trade can no longer go through as proposed. Expire it so it does not sit as a
      // PENDING offer that both sides have accepted and nobody can act on.
      if (err instanceof TradeExecutionAbortedError) {
        await prisma.tradeOffer.updateMany({
          where: { id: tradeOfferId, status: { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] } },
          data: { status: TradeStatus.EXPIRED },
        });
        err.message = `${err.message}. The offer has been expired; propose a new trade if you still want one.`;
        err.expiredOffer = await getTradeOfferById(userId, tradeOfferId);
      }
      throw err;
    }
  }

  const updatedOffer = await getTradeOfferById(userId, tradeOfferId);
  return { offer: updatedOffer, executed: false };
}

export class TradeAlreadyExecutedError extends TradeValidationError {
  constructor() {
    super('This trade offer has already been executed');
    this.name = 'TradeAlreadyExecutedError';
  }
}

/**
 * ATOMIC PLAYER OWNERSHIP TRANSFER
 * Executes inside a single serializable database transaction.
 * Guarantees all-or-nothing player swaps, lineup cleanup, and audit logs.
 */
export async function executeAtomicTrade(
  tradeOfferId: string,
  versionNumber: number
): Promise<TradeTransactionDto> {
  const result = await prisma.$transaction(async (tx) => {
    // 1. Locks, always in this order: both teams (sorted by id), then this offer.
    // Teams first: this execution may expire other offers on the same teams (step 9), and an
    // execution of one of those waits on the team lock here before holding its own offer
    // lock, so the two cannot deadlock. A second execution of this same offer waits too and
    // then sees EXECUTED below instead of failing half-way through the squad moves.
    // Squads are read only after the locks, so the rules in step 6b see squads that no
    // other trade can change until this transaction commits.
    const teamIds = await tx.tradeOffer.findUnique({
      where: { id: tradeOfferId },
      select: { senderTeamId: true, receiverTeamId: true, roomId: true },
    });
    // Trading window before any other lock (closing trading takes it first too), so a trade
    // cannot execute after the deadline or interleave with the close.
    if (teamIds) await lockOpenTradingWindow(tx, teamIds.roomId);
    if (teamIds) {
      for (const teamId of [teamIds.senderTeamId, teamIds.receiverTeamId].sort()) {
        await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR NO KEY UPDATE`;
      }
    }
    await tx.$queryRaw`SELECT id FROM "TradeOffer" WHERE id = ${tradeOfferId} FOR UPDATE`;

    const offer = await tx.tradeOffer.findUnique({
      where: { id: tradeOfferId },
      include: {
        senderTeam: {
          include: {
            squad: { include: { player: { select: { primaryPosition: true } } } },
            finalLineup: { include: { players: true } },
          },
        },
        receiverTeam: {
          include: {
            squad: { include: { player: { select: { primaryPosition: true } } } },
            finalLineup: { include: { players: true } },
          },
        },
        room: {
          include: {
            tradingWindow: true,
            settings: true,
          },
        },
        versions: {
          where: { versionNumber },
          include: {
            players: {
              include: { player: true },
            },
          },
        },
      },
    });

    if (!offer) {
      throw new TradeValidationError('Trade offer not found');
    }

    // 2. Idempotency guard: prevent duplicate execution
    if (offer.status === TradeStatus.EXECUTED) {
      throw new TradeAlreadyExecutedError();
    }

    // 3. Window check
    if (offer.room.tradingWindow?.status !== TradingWindowStatus.OPEN) {
      throw new TradeValidationError('Cannot execute trade: Trading window has closed or paused');
    }

    const version = offer.versions[0];
    if (!version) {
      throw new TradeValidationError(`Proposal version ${versionNumber} not found`);
    }

    // 4. Verify both parties accepted this exact version
    if (!version.senderAccepted || !version.receiverAccepted) {
      throw new TradeValidationError('Cannot execute trade: Both parties have not accepted this proposal version');
    }

    // 5. Re-verify current ownership in Squad
    const senderSquadPlayerIds = new Set(offer.senderTeam.squad.map((s) => s.playerId));
    const receiverSquadPlayerIds = new Set(offer.receiverTeam.squad.map((s) => s.playerId));

    const senderPlayersToTransfer = version.players.filter((p) => p.fromTeamId === offer.senderTeamId);
    const receiverPlayersToTransfer = version.players.filter((p) => p.fromTeamId === offer.receiverTeamId);

    for (const item of senderPlayersToTransfer) {
      if (!senderSquadPlayerIds.has(item.playerId)) {
        throw new TradeExecutionAbortedError(
          `Execution aborted: ${offer.senderTeam.name} no longer owns player "${item.player.name}"`
        );
      }
    }

    for (const item of receiverPlayersToTransfer) {
      if (!receiverSquadPlayerIds.has(item.playerId)) {
        throw new TradeExecutionAbortedError(
          `Execution aborted: ${offer.receiverTeam.name} no longer owns player "${item.player.name}"`
        );
      }
    }

    // 6. Check locked lineups
    if (offer.senderTeam.finalLineup?.status === LineupStatus.LOCKED || offer.receiverTeam.finalLineup?.status === LineupStatus.LOCKED) {
      throw new TradeValidationError('Execution aborted: A team final lineup is locked for tournament play');
    }

    // 6b. Squad size and goalkeeper rules against the squads as they are now. Other trades may
    // have changed either squad since this version was proposed.
    assertSquadRulesAfterTrade({
      senderSquad: offer.senderTeam.squad,
      receiverSquad: offer.receiverTeam.squad,
      senderOutIds: senderPlayersToTransfer.map((p) => p.playerId),
      receiverOutIds: receiverPlayersToTransfer.map((p) => p.playerId),
      minPlayers: offer.room.settings?.minPlayers ?? 11,
      maxPlayers: offer.room.settings?.maxPlayers ?? 18,
      labels: { sender: offer.senderTeam.name, receiver: offer.receiverTeam.name },
    });

    const now = new Date();

    // 7. Ownership Transfer: Delete old Squad records & Insert new Squad records
    for (const item of senderPlayersToTransfer) {
      const oldSquadRecord = offer.senderTeam.squad.find((s) => s.playerId === item.playerId);
      const originalPrice = oldSquadRecord?.purchasePrice ?? item.player.basePrice;

      await tx.squad.delete({
        where: {
          teamId_playerId: {
            teamId: offer.senderTeamId,
            playerId: item.playerId,
          },
        },
      });

      await tx.squad.create({
        data: {
          teamId: offer.receiverTeamId,
          playerId: item.playerId,
          purchasePrice: originalPrice,
          acquiredVia: AcquisitionType.TRADE,
          acquiredAt: now,
        },
      });
    }

    for (const item of receiverPlayersToTransfer) {
      const oldSquadRecord = offer.receiverTeam.squad.find((s) => s.playerId === item.playerId);
      const originalPrice = oldSquadRecord?.purchasePrice ?? item.player.basePrice;

      await tx.squad.delete({
        where: {
          teamId_playerId: {
            teamId: offer.receiverTeamId,
            playerId: item.playerId,
          },
        },
      });

      await tx.squad.create({
        data: {
          teamId: offer.senderTeamId,
          playerId: item.playerId,
          purchasePrice: originalPrice,
          acquiredVia: AcquisitionType.TRADE,
          acquiredAt: now,
        },
      });
    }

    // 8. Lineup Invalidation & Cleanup
    // If sender lineup contained transferred-out players:
    const senderLineup = offer.senderTeam.finalLineup;
    if (senderLineup) {
      const senderOutIds = new Set(senderPlayersToTransfer.map((p) => p.playerId));
      const hasTransferredPlayers = senderLineup.players.some((p) => senderOutIds.has(p.playerId));

      if (hasTransferredPlayers) {
        await tx.finalLineupPlayer.deleteMany({
          where: {
            lineupId: senderLineup.id,
            playerId: { in: Array.from(senderOutIds) },
          },
        });

        await tx.finalLineup.update({
          where: { id: senderLineup.id },
          data: {
            status: LineupStatus.DRAFT,
            isValid: false,
            version: { increment: 1 },
          },
        });
      }
    }

    // If receiver lineup contained transferred-out players:
    const receiverLineup = offer.receiverTeam.finalLineup;
    if (receiverLineup) {
      const receiverOutIds = new Set(receiverPlayersToTransfer.map((p) => p.playerId));
      const hasTransferredPlayers = receiverLineup.players.some((p) => receiverOutIds.has(p.playerId));

      if (hasTransferredPlayers) {
        await tx.finalLineupPlayer.deleteMany({
          where: {
            lineupId: receiverLineup.id,
            playerId: { in: Array.from(receiverOutIds) },
          },
        });

        await tx.finalLineup.update({
          where: { id: receiverLineup.id },
          data: {
            status: LineupStatus.DRAFT,
            isValid: false,
            version: { increment: 1 },
          },
        });
      }
    }

    // 9. Invalidate conflicting pending trade proposals
    const allTransferredPlayerIds = version.players.map((p) => p.playerId);

    const conflictingOffers = await tx.tradeOffer.findMany({
      where: {
        roomId: offer.roomId,
        id: { not: tradeOfferId },
        status: { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] },
        tradedPlayers: {
          some: {
            playerId: { in: allTransferredPlayerIds },
          },
        },
      },
      select: { id: true },
    });

    if (conflictingOffers.length > 0) {
      await tx.tradeOffer.updateMany({
        where: { id: { in: conflictingOffers.map((o) => o.id) } },
        data: { status: TradeStatus.EXPIRED },
      });
    }

    // 10. Create permanent TradeTransaction ledger
    const summaryData = {
      senderTeam: { id: offer.senderTeam.id, name: offer.senderTeam.name },
      receiverTeam: { id: offer.receiverTeam.id, name: offer.receiverTeam.name },
      transferredPlayers: version.players.map((p) => ({
        playerId: p.playerId,
        playerName: p.player.name,
        fromTeamId: p.fromTeamId,
        toTeamId: p.toTeamId,
        // Hidden ratings are no longer stored in new trade summaries (existing rows untouched).
      })),
    };

    const transaction = await tx.tradeTransaction.create({
      data: {
        tradeOfferId,
        roomId: offer.roomId,
        team1Id: offer.senderTeamId,
        team2Id: offer.receiverTeamId,
        versionNumber,
        executedAt: now,
        summary: summaryData,
      },
    });

    // Create TradePlayerTransfer items
    const transferCreations = version.players.map((p) => ({
      transactionId: transaction.id,
      playerId: p.playerId,
      fromTeamId: p.fromTeamId,
      toTeamId: p.toTeamId,
    }));

    await tx.tradePlayerTransfer.createMany({
      data: transferCreations,
    });

    // 11. Mark TradeOffer as EXECUTED
    await tx.tradeOffer.update({
      where: { id: tradeOfferId },
      data: {
        status: TradeStatus.EXECUTED,
        completedAt: now,
      },
    });

    // 12. Format return DTO
    return {
      id: transaction.id,
      tradeOfferId: transaction.tradeOfferId,
      roomId: transaction.roomId,
      team1Id: offer.senderTeamId,
      team1Name: offer.senderTeam.name,
      team2Id: offer.receiverTeamId,
      team2Name: offer.receiverTeam.name,
      versionNumber,
      executedAt: transaction.executedAt.toISOString(),
      transfers: version.players.map((p) => ({
        playerId: p.playerId,
        playerName: p.player.name,
        primaryPosition: p.player.primaryPosition,
        fromTeamId: p.fromTeamId,
        fromTeamName: p.fromTeamId === offer.senderTeamId ? offer.senderTeam.name : offer.receiverTeam.name,
        toTeamId: p.toTeamId,
        toTeamName: p.toTeamId === offer.senderTeamId ? offer.senderTeam.name : offer.receiverTeam.name,
      })),
    };
  });

  return result;
}
