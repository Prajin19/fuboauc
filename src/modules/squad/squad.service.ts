import { prisma } from '@/lib/prisma';
import { POSITION_TO_GROUP } from '../players/types';
import { TeamSquadDetails, SquadPlayerItem, SquadStats } from './types';

export class SquadServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SquadServiceError';
  }
}

/**
 * Retrieves the complete squad of a team, organized by positional group with stats.
 */
export async function getTeamSquad(
  teamId: string,
  currentUserId?: string
): Promise<TeamSquadDetails> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: {
        include: { settings: true },
      },
      members: true,
      squad: {
        include: { player: true },
        orderBy: [{ purchasePrice: 'desc' }, { player: { name: 'asc' } }],
      },
    },
  });

  if (!team) {
    throw new SquadServiceError('Team not found.');
  }

  const room = team.room;
  const settings = room.settings;
  const isCaptain = currentUserId ? team.captainId === currentUserId : false;
  const isMember = currentUserId ? team.members.some((m) => m.userId === currentUserId) : false;

  const squadCapacity = settings?.squadSize || 15;
  const minSquadSize = settings?.minPlayers || 11;

  const allPlayers: SquadPlayerItem[] = team.squad.map((s) => {
    const p = s.player;
    return {
      id: s.id,
      playerId: p.id,
      name: p.name,
      photoUrl: p.photoUrl,
      primaryPosition: p.primaryPosition,
      secondaryPosition: p.secondaryPosition,
      positionGroup: POSITION_TO_GROUP[p.primaryPosition],
      nationality: p.nationality,
      age: p.age,
      careerStatus: p.careerStatus,
      purchasePrice: s.purchasePrice,
      acquiredVia: s.acquiredVia,
      acquiredAt: s.acquiredAt.toISOString(),
    };
  });

  const playersByGroup = {
    GOALKEEPER: allPlayers.filter((p) => p.positionGroup === 'GOALKEEPER'),
    DEFENDER: allPlayers.filter((p) => p.positionGroup === 'DEFENDER'),
    MIDFIELDER: allPlayers.filter((p) => p.positionGroup === 'MIDFIELDER'),
    ATTACKER: allPlayers.filter((p) => p.positionGroup === 'ATTACKER'),
  };

  const totalExpenditure = Number(
    allPlayers.reduce((acc, p) => acc + p.purchasePrice, 0).toFixed(2)
  );

  const stats: SquadStats = {
    totalPlayers: allPlayers.length,
    goalkeepersCount: playersByGroup.GOALKEEPER.length,
    defendersCount: playersByGroup.DEFENDER.length,
    midfieldersCount: playersByGroup.MIDFIELDER.length,
    attackersCount: playersByGroup.ATTACKER.length,
    totalExpenditure,
    remainingPurse: team.purse,
    initialPurse: team.initialPurse,
    squadCapacity,
    minSquadSize,
    availableSlots: Math.max(0, squadCapacity - allPlayers.length),
  };

  return {
    teamId: team.id,
    teamName: team.name,
    badge: team.badge,
    roomId: room.id,
    roomCode: room.code,
    roomName: room.name,
    isCaptain,
    canEdit: isCaptain || isMember,
    stats,
    playersByGroup,
    allPlayers,
  };
}
