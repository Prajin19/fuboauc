import { prisma } from '@/lib/prisma';
import { TradeTransactionDto } from './types';
import { resolveRoom } from '@/modules/chat/room-chat.service';

/**
 * Retrieves the complete audit history of all executed trades in a room.
 */
export async function getRoomTradeHistory(roomCodeOrId: string): Promise<TradeTransactionDto[]> {
  const room = await resolveRoom(roomCodeOrId);

  const transactions = await prisma.tradeTransaction.findMany({
    where: { roomId: room.id },
    orderBy: { executedAt: 'desc' },
    include: {
      team1: true,
      team2: true,
      playerTransfers: {
        include: {
          player: true,
          fromTeam: true,
          toTeam: true,
        },
      },
    },
  });

  return transactions.map((t) => ({
    id: t.id,
    tradeOfferId: t.tradeOfferId,
    roomId: t.roomId,
    team1Id: t.team1Id,
    team1Name: t.team1.name,
    team2Id: t.team2Id,
    team2Name: t.team2.name,
    versionNumber: t.versionNumber,
    executedAt: t.executedAt.toISOString(),
    transfers: t.playerTransfers.map((pt) => ({
      playerId: pt.playerId,
      playerName: pt.player.name,
      primaryPosition: pt.player.primaryPosition,
      fromTeamId: pt.fromTeamId,
      fromTeamName: pt.fromTeam.name,
      toTeamId: pt.toTeamId,
      toTeamName: pt.toTeam.name,
    })),
  }));
}

/**
 * Retrieves transfer history for a specific team.
 */
export async function getTeamTradeHistory(teamId: string): Promise<TradeTransactionDto[]> {
  const transactions = await prisma.tradeTransaction.findMany({
    where: {
      OR: [{ team1Id: teamId }, { team2Id: teamId }],
    },
    orderBy: { executedAt: 'desc' },
    include: {
      team1: true,
      team2: true,
      playerTransfers: {
        include: {
          player: true,
          fromTeam: true,
          toTeam: true,
        },
      },
    },
  });

  return transactions.map((t) => ({
    id: t.id,
    tradeOfferId: t.tradeOfferId,
    roomId: t.roomId,
    team1Id: t.team1Id,
    team1Name: t.team1.name,
    team2Id: t.team2Id,
    team2Name: t.team2.name,
    versionNumber: t.versionNumber,
    executedAt: t.executedAt.toISOString(),
    transfers: t.playerTransfers.map((pt) => ({
      playerId: pt.playerId,
      playerName: pt.player.name,
      primaryPosition: pt.player.primaryPosition,
      fromTeamId: pt.fromTeamId,
      fromTeamName: pt.fromTeam.name,
      toTeamId: pt.toTeamId,
      toTeamName: pt.toTeam.name,
    })),
  }));
}
