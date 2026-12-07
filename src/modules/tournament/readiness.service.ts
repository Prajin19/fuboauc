import { prisma } from '@/lib/prisma';
import { LineupStatus, RoomStatus, TradingWindowStatus } from '@prisma/client';
import { TournamentReadinessResult, TeamReadinessDetail } from './types';
import { resolveRoom } from '@/modules/trading/trading-window.service';

export class TournamentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TournamentError';
  }
}

/**
 * Validates whether a room is ready to initiate or generate the tournament.
 */
export async function checkTournamentReadiness(roomCodeOrId: string): Promise<TournamentReadinessResult> {
  const room = await resolveRoom(roomCodeOrId);
  const fullRoom = await prisma.room.findUnique({
    where: { id: room.id },
    include: {
      tradingWindow: true,
      teams: {
        include: {
          finalLineup: {
            include: {
              players: true,
            },
          },
        },
      },
    },
  });

  if (!fullRoom) {
    throw new TournamentError(`Room "${roomCodeOrId}" not found`);
  }

  const issues: string[] = [];
  /** Issues about the room itself (not about one team's lineup). */
  const roomIssues: string[] = [];

  // 1. Room Status check
  if (fullRoom.status === RoomStatus.WAITING || fullRoom.status === RoomStatus.REGISTRATION_CLOSED) {
    roomIssues.push('Auction has not started or completed yet');
  } else if (fullRoom.status === RoomStatus.AUCTION_ACTIVE || fullRoom.status === RoomStatus.AUCTION_READY) {
    roomIssues.push('Auction is currently in progress');
  }

  // 2. Trading window check
  const tradingStatus = fullRoom.tradingWindow?.status ?? TradingWindowStatus.NOT_STARTED;
  if (tradingStatus === TradingWindowStatus.OPEN || tradingStatus === TradingWindowStatus.PAUSED) {
    roomIssues.push('Trading window is still active. Please close trading before starting the tournament.');
  }
  issues.push(...roomIssues);

  // 3. Minimum participating teams check
  const totalTeams = fullRoom.teams.length;
  if (totalTeams < 2) {
    issues.push(`At least 2 participating franchises are required for a tournament (current: ${totalTeams})`);
  }

  // 4. Lineup verification for every team
  const teamsDetails: TeamReadinessDetail[] = [];

  for (const team of fullRoom.teams) {
    const lineup = team.finalLineup;
    const hasLineup = Boolean(lineup);
    const isSubmitted = lineup ? lineup.status === LineupStatus.SUBMITTED || lineup.status === LineupStatus.LOCKED : false;
    const isLocked = lineup ? lineup.status === LineupStatus.LOCKED : false;
    const isValid = lineup ? lineup.isValid : false;
    const playerCount = lineup ? lineup.players.length : 0;
    const averageRating = lineup ? Math.round(lineup.averageRating) : 0;

    teamsDetails.push({
      teamId: team.id,
      teamName: team.name,
      badge: team.badge,
      hasLineup,
      isSubmitted,
      isLocked,
      isValid,
      playerCount,
      averageRating,
    });

    if (!hasLineup) {
      issues.push(`Team "${team.name}" has not created a starting XI`);
    } else if (playerCount !== 11) {
      issues.push(`Team "${team.name}" has ${playerCount} starting players (exactly 11 required)`);
    } else if (!isValid) {
      issues.push(`Team "${team.name}" has an invalid formation/lineup configuration`);
    } else if (!isLocked) {
      issues.push(`Team "${team.name}" starting XI is not locked (status: ${lineup?.status})`);
    }
  }

  return {
    isReady: issues.length === 0,
    issues,
    roomIssues,
    roomStatus: fullRoom.status,
    tradingWindowStatus: tradingStatus,
    totalTeams,
    teams: teamsDetails,
  };
}

/** A team takes part in a tournament when its starting eleven is legal and locked. */
export function isTeamReadyForTournament(team: { finalLineup: { status: LineupStatus; isValid: boolean } | null }): boolean {
  return team.finalLineup?.status === LineupStatus.LOCKED && team.finalLineup.isValid === true;
}

/**
 * Admin action to automatically lock all valid submitted lineups in the room
 * to simplify tournament kickoff when all managers have submitted their 11.
 */
export async function autoLockTeamsLineups(adminUserId: string, roomCodeOrId: string) {
  const room = await resolveRoom(roomCodeOrId);
  if (room.adminId !== adminUserId) {
    throw new TournamentError('Only the room administrator can auto-lock team lineups');
  }

  const teams = await prisma.team.findMany({
    where: { roomId: room.id },
    include: {
      finalLineup: {
        include: { players: true },
      },
    },
  });

  const updatedTeams: string[] = [];

  for (const team of teams) {
    if (team.finalLineup && team.finalLineup.status !== LineupStatus.LOCKED) {
      if (team.finalLineup.players.length === 11 && team.finalLineup.isValid) {
        await prisma.finalLineup.update({
          where: { id: team.finalLineup.id },
          data: {
            status: LineupStatus.LOCKED,
            lockedAt: new Date(),
          },
        });
        updatedTeams.push(team.name);
      }
    }
  }

  return {
    lockedCount: updatedTeams.length,
    teams: updatedTeams,
  };
}
