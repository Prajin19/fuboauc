import { prisma } from '@/lib/prisma';
import { MatchStatus, TournamentStatus } from '@prisma/client';
import { simulateFootballMatch, SimTeamInput, SimTeamPlayer } from './match-engine.service';
import { checkAndAdvanceTournament, getTournamentSnapshot } from '@/modules/tournament/tournament-lifecycle.service';
import { TournamentError } from '@/modules/tournament/readiness.service';
import { MatchDetailItem } from '@/modules/tournament/types';

/**
 * Prepares team lineup data for the match engine.
 */
async function getSimTeamInput(teamId: string): Promise<SimTeamInput> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      finalLineup: {
        include: {
          players: {
            include: {
              player: true,
            },
          },
        },
      },
    },
  });

  if (!team || !team.finalLineup) {
    throw new TournamentError(`Team "${teamId}" or its starting XI was not found`);
  }

  const lineup = team.finalLineup;
  const players: SimTeamPlayer[] = lineup.players.map((lp) => ({
    id: lp.player.id,
    name: lp.player.name,
    overallRating: lp.player.overallRating,
    pace: lp.player.pace,
    shooting: lp.player.shooting,
    passing: lp.player.passing,
    dribbling: lp.player.dribbling,
    defending: lp.player.defending,
    physical: lp.player.physical,
    goalkeeperRating: lp.player.goalkeeperRating,
    primaryPosition: lp.player.primaryPosition,
    assignedPosition: lp.assignedPosition,
    isGoalkeeper: lp.isGoalkeeper,
  }));

  return {
    id: team.id,
    name: team.name,
    badge: team.badge,
    formation: lineup.formation,
    averageRating: lineup.averageRating,
    goalkeeperRating: lineup.goalkeeperRating,
    defensiveRating: lineup.defensiveRating,
    midfieldRating: lineup.midfieldRating,
    attackingRating: lineup.attackingRating,
    players,
  };
}

/**
 * Simulates a single scheduled match and records events, statistics, and reports.
 */
export async function simulateMatch(matchId: string, currentUserId?: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      tournament: {
        include: { room: true },
      },
      homeTeam: true,
      awayTeam: true,
    },
  });

  if (!match) {
    throw new TournamentError(`Match with ID "${matchId}" not found`);
  }

  if (match.status === MatchStatus.SIMULATED) {
    throw new TournamentError(`Match "${matchId}" has already been simulated`);
  }

  if (currentUserId && match.tournament.room.adminId !== currentUserId) {
    // Check if member
    const membership = await prisma.roomMembership.findUnique({
      where: {
        roomId_userId: {
          roomId: match.tournament.roomId,
          userId: currentUserId,
        },
      },
    });
    if (!membership) {
      throw new TournamentError('Unauthorized to simulate matches in this room');
    }
  }

  // 1. Prepare simulation inputs for home and away teams
  const [homeSimInput, awaySimInput] = await Promise.all([
    getSimTeamInput(match.homeTeamId),
    getSimTeamInput(match.awayTeamId),
  ]);

  const isKnockout = match.stage !== 'LEAGUE';
  const seed = match.seed ?? `${match.id}-${match.homeTeamId}-${match.awayTeamId}`;

  // 2. Run simulation engine
  const result = simulateFootballMatch(homeSimInput, awaySimInput, isKnockout, seed);

  // 3. Atomically persist match results, statistics, and events in database
  await prisma.$transaction(async (tx) => {
    // Update Match record
    await tx.match.update({
      where: { id: match.id },
      data: {
        homeScore: result.homeScore,
        awayScore: result.awayScore,
        homePenaltyScore: result.homePenaltyScore,
        awayPenaltyScore: result.awayPenaltyScore,
        status: MatchStatus.SIMULATED,
        reportText: result.reportText,
        mvpPlayerId: result.mvpPlayerId,
        simulatedAt: new Date(),
      },
    });

    // Create MatchStatistics record
    await tx.matchStatistics.create({
      data: {
        matchId: match.id,
        homePossession: result.statistics.homePossession,
        awayPossession: result.statistics.awayPossession,
        homeShots: result.statistics.homeShots,
        awayShots: result.statistics.awayShots,
        homeShotsOnTarget: result.statistics.homeShotsOnTarget,
        awayShotsOnTarget: result.statistics.awayShotsOnTarget,
        homeFouls: result.statistics.homeFouls,
        awayFouls: result.statistics.awayFouls,
        homeCorners: result.statistics.homeCorners,
        awayCorners: result.statistics.awayCorners,
        homeOffsides: result.statistics.homeOffsides,
        awayOffsides: result.statistics.awayOffsides,
        homeYellowCards: result.statistics.homeYellowCards,
        awayYellowCards: result.statistics.awayYellowCards,
        homeRedCards: result.statistics.homeRedCards,
        awayRedCards: result.statistics.awayRedCards,
        homeSaves: result.statistics.homeSaves,
        awaySaves: result.statistics.awaySaves,
      },
    });

    // Create MatchEvent records
    if (result.events.length > 0) {
      await tx.matchEvent.createMany({
        data: result.events.map((e) => ({
          matchId: match.id,
          minute: e.minute,
          eventType: e.eventType,
          teamId: e.teamId,
          playerId: e.playerId ?? null,
          assistPlayerId: e.assistPlayerId ?? null,
          description: e.description,
        })),
      });
    }
  });

  // 4. Trigger tournament progression check (advances bracket / playoffs / crowns champion)
  await checkAndAdvanceTournament(match.tournamentId);

  // 5. Fetch updated match details with relations
  const updatedMatch = await prisma.match.findUnique({
    where: { id: match.id },
    include: {
      homeTeam: true,
      awayTeam: true,
      events: {
        include: {
          player: true,
          assistPlayer: true,
        },
        orderBy: [{ minute: 'asc' }],
      },
      statistics: true,
      mvpPlayer: true,
    },
  });

  return updatedMatch;
}

/**
 * Automatic simulation: plays the next scheduled match of the room's running tournament
 * (earliest round first), creating the next knockout round first when one is due. Returns
 * the simulated match (null when there was nothing to play) and whether the tournament is
 * now complete.
 */
export async function simulateNextScheduledMatch(
  roomId: string
): Promise<{ tournamentId: string | null; match: Awaited<ReturnType<typeof simulateMatch>> | null; completed: boolean }> {
  const tournament = await prisma.tournament.findFirst({ where: { roomId }, orderBy: { createdAt: 'desc' } });
  if (!tournament) return { tournamentId: null, match: null, completed: false };
  if (tournament.status === TournamentStatus.COMPLETED) return { tournamentId: tournament.id, match: null, completed: true };

  const nextScheduled = () =>
    prisma.match.findFirst({
      where: { tournamentId: tournament.id, status: MatchStatus.SCHEDULED },
      orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
    });
  let next = await nextScheduled();
  if (!next) {
    await checkAndAdvanceTournament(tournament.id);
    next = await nextScheduled();
  }

  let match: Awaited<ReturnType<typeof simulateMatch>> | null = null;
  if (next) {
    try {
      match = await simulateMatch(next.id);
    } catch (err) {
      // Simulated by someone else in the meantime: nothing to report for this step.
      if (!(err instanceof TournamentError && /already been simulated/.test(err.message))) throw err;
    }
  }
  const after = await prisma.tournament.findUnique({ where: { id: tournament.id }, select: { status: true } });
  return { tournamentId: tournament.id, match, completed: after?.status === TournamentStatus.COMPLETED };
}

/**
 * Simulates all scheduled matches in a specific round.
 */
export async function simulateRound(
  tournamentId: string,
  roundNumber: number,
  currentUserId?: string
) {
  const matches = await prisma.match.findMany({
    where: {
      tournamentId,
      roundNumber,
      status: MatchStatus.SCHEDULED,
    },
    orderBy: [{ matchOrder: 'asc' }],
  });

  const simulated = [];
  for (const m of matches) {
    const res = await simulateMatch(m.id, currentUserId);
    simulated.push(res);
  }

  return simulated;
}

/**
 * Simulates all remaining scheduled matches in the entire tournament until completion.
 */
export async function simulateAllMatches(tournamentId: string, currentUserId?: string) {
  let iterations = 0;
  const maxIterations = 60; // Safety guard

  while (iterations < maxIterations) {
    iterations++;

    // Find first scheduled match
    const nextMatch = await prisma.match.findFirst({
      where: {
        tournamentId,
        status: MatchStatus.SCHEDULED,
      },
      orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
    });

    if (!nextMatch) {
      // Check if bracket can advance and produce more matches
      await checkAndAdvanceTournament(tournamentId);

      const checkMore = await prisma.match.findFirst({
        where: {
          tournamentId,
          status: MatchStatus.SCHEDULED,
        },
      });

      if (!checkMore) {
        // Tournament fully simulated!
        break;
      }
      continue;
    }

    await simulateMatch(nextMatch.id, currentUserId);
  }

  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
  });

  if (tournament) {
    return getTournamentSnapshot(tournament.roomId);
  }

  return null;
}
