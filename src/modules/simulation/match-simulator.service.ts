import { prisma } from '@/lib/prisma';
import { MatchStatus, Prisma, TournamentStatus } from '@prisma/client';
import { simulateFootballMatch, SimTeamInput, SimTeamPlayer } from './match-engine.service';
import type { MatchSimulationResult } from './types';
import { enginePlayerInputs } from './rating-inputs';
import { checkAndAdvanceTournament, getTournamentSnapshot } from '@/modules/tournament/tournament-lifecycle.service';
import { TournamentError } from '@/modules/tournament/readiness.service';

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
    // His rating at the place he plays, and his stats as the engine's attributes.
    ...enginePlayerInputs(lp.player, lp.assignedPosition),
    primaryPosition: lp.player.primaryPosition,
    assignedPosition: lp.assignedPosition,
    isGoalkeeper: lp.isGoalkeeper,
    pitchX: lp.pitchCoordinateX,
    pitchY: lp.pitchCoordinateY,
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

/** A match whose result has been worked out but not saved yet (it is being shown live). */
export interface PreparedMatch {
  match: {
    id: string;
    tournamentId: string;
    roundNumber: number;
    matchOrder: number;
    stage: string;
    homeTeamId: string;
    homeTeamName: string;
    awayTeamId: string;
    awayTeamName: string;
  };
  result: MatchSimulationResult;
}

/**
 * Works out a scheduled match's result from both elevens (nothing is saved). The seed is fixed
 * per match, so preparing the same match again gives the same result and replay.
 */
export async function prepareMatchSimulation(matchId: string, currentUserId?: string): Promise<PreparedMatch> {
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

  const [homeSimInput, awaySimInput] = await Promise.all([
    getSimTeamInput(match.homeTeamId),
    getSimTeamInput(match.awayTeamId),
  ]);

  const isKnockout = match.stage !== 'LEAGUE';
  const seed = match.seed ?? `${match.id}-${match.homeTeamId}-${match.awayTeamId}`;
  const result = simulateFootballMatch(homeSimInput, awaySimInput, isKnockout, seed);

  return {
    match: {
      id: match.id,
      tournamentId: match.tournamentId,
      roundNumber: match.roundNumber,
      matchOrder: match.matchOrder,
      stage: match.stage,
      homeTeamId: match.homeTeamId,
      homeTeamName: match.homeTeam.name,
      awayTeamId: match.awayTeamId,
      awayTeamName: match.awayTeam.name,
    },
    result,
  };
}

/**
 * Saves a prepared match: score, statistics, key events and the replay, in one transaction that
 * only a still-scheduled match passes; then advances the tournament (next knockout round,
 * champion).
 */
export async function saveMatchResult({ match, result }: PreparedMatch): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.match.updateMany({
      where: { id: match.id, status: MatchStatus.SCHEDULED },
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
    if (updated.count === 0) {
      throw new TournamentError(`Match "${match.id}" has already been simulated`);
    }

    await tx.matchStatistics.create({
      data: {
        matchId: match.id,
        ...result.statistics,
      },
    });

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

    await tx.matchReplay.create({
      data: { matchId: match.id, version: result.replay.version, data: result.replay as unknown as Prisma.InputJsonValue },
    });
  });

  // Advances the bracket / playoffs, crowns the champion.
  await checkAndAdvanceTournament(match.tournamentId);
}

/**
 * Simulates a single scheduled match at once and records its result, statistics, events and
 * replay (the live tournament shows each match first: see the phase driver).
 */
export async function simulateMatch(matchId: string, currentUserId?: string) {
  const prepared = await prepareMatchSimulation(matchId, currentUserId);
  await saveMatchResult(prepared);

  return prisma.match.findUnique({
    where: { id: matchId },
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
}

/**
 * The next match of the room's running tournament (earliest round first), worked out but not
 * saved, creating the next knockout round first when one is due. prepared is null when there is
 * nothing to play; completed says whether the tournament is over.
 */
export async function prepareNextScheduledMatch(
  roomId: string
): Promise<{ tournamentId: string | null; prepared: PreparedMatch | null; completed: boolean }> {
  const tournament = await prisma.tournament.findFirst({ where: { roomId }, orderBy: { createdAt: 'desc' } });
  if (!tournament) return { tournamentId: null, prepared: null, completed: false };
  if (tournament.status === TournamentStatus.COMPLETED) return { tournamentId: tournament.id, prepared: null, completed: true };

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
  if (next) return { tournamentId: tournament.id, prepared: await prepareMatchSimulation(next.id), completed: false };

  const after = await prisma.tournament.findUnique({ where: { id: tournament.id }, select: { status: true } });
  return { tournamentId: tournament.id, prepared: null, completed: after?.status === TournamentStatus.COMPLETED };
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
