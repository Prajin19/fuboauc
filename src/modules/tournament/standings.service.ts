import { prisma } from '@/lib/prisma';
import { MatchStatus, MatchEventType } from '@prisma/client';
import { StandingRow, TopPerformerItem } from './types';

/**
 * Computes official league standings from simulated matches in a tournament.
 */
export async function calculateStandings(tournamentId: string): Promise<StandingRow[]> {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    include: {
      room: {
        include: {
          teams: true,
        },
      },
      matches: {
        where: {
          status: MatchStatus.SIMULATED,
          stage: 'LEAGUE',
        },
        include: {
          homeTeam: true,
          awayTeam: true,
        },
        orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
      },
    },
  });

  if (!tournament) return [];

  // Teams that play in this tournament (a team without a legal eleven may sit it out).
  const fixtures = await prisma.match.findMany({ where: { tournamentId }, select: { homeTeamId: true, awayTeamId: true } });
  const participants = new Set(fixtures.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
  const teams = participants.size > 0 ? tournament.room.teams.filter((t) => participants.has(t.id)) : tournament.room.teams;
  const tableMap = new Map<
    string,
    {
      teamId: string;
      teamName: string;
      badge: string | null;
      played: number;
      won: number;
      drawn: number;
      lost: number;
      goalsFor: number;
      goalsAgainst: number;
      points: number;
      form: ('W' | 'D' | 'L')[];
    }
  >();

  // Initialize table rows for all teams
  for (const team of teams) {
    tableMap.set(team.id, {
      teamId: team.id,
      teamName: team.name,
      badge: team.badge,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      points: 0,
      form: [],
    });
  }

  // Process all simulated league matches
  for (const match of tournament.matches) {
    const home = tableMap.get(match.homeTeamId);
    const away = tableMap.get(match.awayTeamId);

    if (!home || !away) continue;

    home.played += 1;
    away.played += 1;
    home.goalsFor += match.homeScore;
    home.goalsAgainst += match.awayScore;
    away.goalsFor += match.awayScore;
    away.goalsAgainst += match.homeScore;

    if (match.homeScore > match.awayScore) {
      home.won += 1;
      home.points += 3;
      home.form.push('W');
      away.lost += 1;
      away.form.push('L');
    } else if (match.homeScore < match.awayScore) {
      away.won += 1;
      away.points += 3;
      away.form.push('W');
      home.lost += 1;
      home.form.push('L');
    } else {
      home.drawn += 1;
      home.points += 1;
      home.form.push('D');
      away.drawn += 1;
      away.points += 1;
      away.form.push('D');
    }
  }

  // Convert map to array and sort with tiebreakers
  const rows = Array.from(tableMap.values()).map((row) => ({
    ...row,
    goalDifference: row.goalsFor - row.goalsAgainst,
    // Keep last 5 matches for form
    form: row.form.slice(-5),
  }));

  rows.sort((a, b) => {
    // 1. Points
    if (b.points !== a.points) return b.points - a.points;
    // 2. Goal Difference
    if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
    // 3. Goals For
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    // 4. Most Wins
    if (b.won !== a.won) return b.won - a.won;
    // 5. Alphabetical
    return a.teamName.localeCompare(b.teamName);
  });

  return rows.map((r, idx) => ({
    rank: idx + 1,
    ...r,
  }));
}

/**
 * Retrieves the top performers (Scorers, Assists, and MVPs) across a tournament.
 */
export async function getTopPerformers(tournamentId: string) {
  // 1. Top Scorers (GOAL & PENALTY_GOAL)
  const goalEvents = await prisma.matchEvent.findMany({
    where: {
      match: { tournamentId },
      eventType: { in: [MatchEventType.GOAL, MatchEventType.PENALTY_GOAL] },
      playerId: { not: null },
    },
    include: {
      player: true,
      match: {
        include: {
          homeTeam: true,
          awayTeam: true,
        },
      },
    },
  });

  const scorerCounts = new Map<
    string,
    { player: any; teamId: string; teamName: string; count: number }
  >();

  for (const event of goalEvents) {
    if (!event.playerId || !event.player) continue;
    const existing = scorerCounts.get(event.playerId);
    const teamName =
      event.teamId === event.match.homeTeamId
        ? event.match.homeTeam.name
        : event.match.awayTeam.name;

    if (existing) {
      existing.count += 1;
    } else {
      scorerCounts.set(event.playerId, {
        player: event.player,
        teamId: event.teamId,
        teamName,
        count: 1,
      });
    }
  }

  const topScorers: TopPerformerItem[] = Array.from(scorerCounts.values())
    .sort((a, b) => b.count - a.count || a.player.name.localeCompare(b.player.name))
    .slice(0, 5)
    .map((s) => ({
      playerId: s.player.id,
      playerName: s.player.name,
      teamId: s.teamId,
      teamName: s.teamName,
      photoUrl: s.player.photoUrl,
      count: s.count,
    }));

  // 2. Top Assists
  const assistEvents = await prisma.matchEvent.findMany({
    where: {
      match: { tournamentId },
      assistPlayerId: { not: null },
    },
    include: {
      assistPlayer: true,
      match: {
        include: {
          homeTeam: true,
          awayTeam: true,
        },
      },
    },
  });

  const assistCounts = new Map<
    string,
    { player: any; teamId: string; teamName: string; count: number }
  >();

  for (const event of assistEvents) {
    if (!event.assistPlayerId || !event.assistPlayer) continue;
    const existing = assistCounts.get(event.assistPlayerId);
    const teamName =
      event.teamId === event.match.homeTeamId
        ? event.match.homeTeam.name
        : event.match.awayTeam.name;

    if (existing) {
      existing.count += 1;
    } else {
      assistCounts.set(event.assistPlayerId, {
        player: event.assistPlayer,
        teamId: event.teamId,
        teamName,
        count: 1,
      });
    }
  }

  const topAssists: TopPerformerItem[] = Array.from(assistCounts.values())
    .sort((a, b) => b.count - a.count || a.player.name.localeCompare(b.player.name))
    .slice(0, 5)
    .map((s) => ({
      playerId: s.player.id,
      playerName: s.player.name,
      teamId: s.teamId,
      teamName: s.teamName,
      photoUrl: s.player.photoUrl,
      count: s.count,
    }));

  // 3. Top MVP recipients
  const mvpMatches = await prisma.match.findMany({
    where: {
      tournamentId,
      mvpPlayerId: { not: null },
    },
    include: {
      mvpPlayer: true,
      homeTeam: true,
      awayTeam: true,
    },
  });

  const mvpCounts = new Map<
    string,
    { player: any; teamId: string; teamName: string; count: number }
  >();

  for (const m of mvpMatches) {
    if (!m.mvpPlayerId || !m.mvpPlayer) continue;
    const existing = mvpCounts.get(m.mvpPlayerId);
    // Find player's team: check if player is in home or away match
    const teamName = m.homeTeam.name;
    const teamId = m.homeTeamId;

    if (existing) {
      existing.count += 1;
    } else {
      mvpCounts.set(m.mvpPlayerId, {
        player: m.mvpPlayer,
        teamId,
        teamName,
        count: 1,
      });
    }
  }

  const topRated: TopPerformerItem[] = Array.from(mvpCounts.values())
    .sort((a, b) => b.count - a.count || a.player.name.localeCompare(b.player.name))
    .slice(0, 5)
    .map((m) => ({
      playerId: m.player.id,
      playerName: m.player.name,
      teamId: m.teamId,
      teamName: m.teamName,
      photoUrl: m.player.photoUrl,
      count: m.count,
    }));

  return {
    topScorers,
    topAssists,
    topRated,
  };
}
