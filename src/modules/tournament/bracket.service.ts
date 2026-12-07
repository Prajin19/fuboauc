import { prisma } from '@/lib/prisma';
import { MatchStatus } from '@prisma/client';
import { BracketRound, BracketMatch } from './types';

/**
 * Returns stage display label
 */
export function getStageName(stage: string): string {
  const roundOf = /^ROUND_OF_(\d+)$/.exec(stage);
  if (roundOf) return `Round of ${roundOf[1]}`;
  switch (stage) {
    case 'QUARTER_FINAL':
      return 'Quarter-Finals';
    case 'SEMI_FINAL':
    case 'PLAYOFF_SEMI':
      return 'Semi-Finals';
    case 'FINAL':
    case 'PLAYOFF_FINAL':
      return 'Grand Final';
    default:
      return stage.replace('_', ' ');
  }
}

/**
 * Determines the winner team ID of a match.
 */
export function determineMatchWinner(match: {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  homePenaltyScore?: number | null;
  awayPenaltyScore?: number | null;
  status: MatchStatus;
}): string | null {
  if (match.status !== MatchStatus.SIMULATED) return null;

  if (match.homeScore > match.awayScore) {
    return match.homeTeamId;
  }
  if (match.awayScore > match.homeScore) {
    return match.awayTeamId;
  }

  // Tied on normal time -> check penalties
  if (
    match.homePenaltyScore !== undefined &&
    match.homePenaltyScore !== null &&
    match.awayPenaltyScore !== undefined &&
    match.awayPenaltyScore !== null
  ) {
    if (match.homePenaltyScore > match.awayPenaltyScore) {
      return match.homeTeamId;
    }
    if (match.awayPenaltyScore > match.homePenaltyScore) {
      return match.awayTeamId;
    }
  }

  // Fallback default: home team
  return match.homeTeamId;
}

/**
 * Constructs the bracket structure for a tournament.
 */
export async function getTournamentBracket(tournamentId: string): Promise<BracketRound[]> {
  const matches = await prisma.match.findMany({
    where: {
      tournamentId,
      stage: { not: 'LEAGUE' },
    },
    include: {
      homeTeam: true,
      awayTeam: true,
    },
    orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
  });

  if (matches.length === 0) return [];

  // Group by stage, earliest round first (ROUND_OF_32, ROUND_OF_16, quarter-finals, ...)
  const roundsOf = Array.from(new Set(matches.map((m) => m.stage)))
    .filter((st) => /^ROUND_OF_\d+$/.test(st))
    .sort((x, y) => Number(y.slice(9)) - Number(x.slice(9)));
  const stageOrder = [...roundsOf, 'QUARTER_FINAL', 'SEMI_FINAL', 'PLAYOFF_SEMI', 'FINAL', 'PLAYOFF_FINAL'];
  const stageMap = new Map<string, BracketMatch[]>();

  for (const m of matches) {
    const winnerId = determineMatchWinner(m);
    const bracketMatch: BracketMatch = {
      matchId: m.id,
      roundNumber: m.roundNumber,
      stage: m.stage,
      matchOrder: m.matchOrder,
      homeTeam: {
        id: m.homeTeam.id,
        name: m.homeTeam.name,
        badge: m.homeTeam.badge,
        score: m.homeScore,
        penaltyScore: m.homePenaltyScore,
        isWinner: winnerId === m.homeTeam.id,
      },
      awayTeam: {
        id: m.awayTeam.id,
        name: m.awayTeam.name,
        badge: m.awayTeam.badge,
        score: m.awayScore,
        penaltyScore: m.awayPenaltyScore,
        isWinner: winnerId === m.awayTeam.id,
      },
      status: m.status,
      winnerTeamId: winnerId,
    };

    const existing = stageMap.get(m.stage) || [];
    existing.push(bracketMatch);
    stageMap.set(m.stage, existing);
  }

  const result: BracketRound[] = [];

  for (const stage of stageOrder) {
    const matchesInStage = stageMap.get(stage);
    if (matchesInStage && matchesInStage.length > 0) {
      result.push({
        stage,
        roundName: getStageName(stage),
        roundNumber: matchesInStage[0].roundNumber,
        matches: matchesInStage,
      });
    }
  }

  return result;
}
