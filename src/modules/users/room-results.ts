import { MatchEventType, MatchStatus, Prisma, RoomStatus, TournamentStatus, UserRoomResult } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { calculateStandings } from '@/modules/tournament/standings.service';
import { determineMatchWinner } from '@/modules/tournament/bracket.service';

/**
 * Each user's result in a finished room (UserRoomResult): saved when the room's tournament ends,
 * so it can be looked back on after the room is closed and its data deleted. Saving is safe to
 * repeat: a user's result for a room is written once and never changed.
 */

/** The results table is not there yet (its migration has not been applied to this database). */
export class RoomResultsUnavailableError extends Error {
  constructor() {
    super('Room results are not available on this server yet');
  }
}

function isMissingTable(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2021' || err.code === 'P2022');
}

function ordinal(n: number) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** Place and label for a team knocked out in this stage (both beaten semi-finalists are 3rd). */
function knockedOut(stage: string): { place: number | null; finish: string } {
  if (stage === 'FINAL' || stage === 'PLAYOFF_FINAL') return { place: 2, finish: 'Runner-up' };
  if (stage === 'SEMI_FINAL' || stage === 'PLAYOFF_SEMI') return { place: 3, finish: 'Semi-finals' };
  if (stage === 'QUARTER_FINAL') return { place: 5, finish: 'Quarter-finals' };
  const roundOf = /^ROUND_OF_(\d+)$/.exec(stage);
  if (roundOf) return { place: Number(roundOf[1]) / 2 + 1, finish: `Round of ${roundOf[1]}` };
  return { place: null, finish: 'Knockout stage' };
}

/**
 * Saves every member's result for a room whose tournament has finished. Does nothing for a room
 * that has not finished, a practice (demo) room, or results already saved. Returns how many
 * results were written.
 */
export async function saveRoomResults(roomId: string): Promise<number> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    select: {
      id: true,
      code: true,
      name: true,
      isDemo: true,
      tournaments: {
        where: { status: TournamentStatus.COMPLETED },
        orderBy: { updatedAt: 'desc' },
        take: 1,
        include: { matches: { where: { status: MatchStatus.SIMULATED } } },
      },
      teams: {
        select: {
          id: true,
          name: true,
          captainId: true,
          members: { select: { userId: true } },
          purchases: { select: { price: true, player: { select: { name: true } } } },
          _count: { select: { squad: true } },
        },
      },
    },
  });
  const tournament = room?.tournaments[0];
  if (!room || room.isDemo || !tournament) return 0;

  const matches = tournament.matches;
  const playing = new Set(matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
  const hasLeague = matches.some((m) => m.stage === 'LEAGUE');
  const leagueRank = new Map(
    hasLeague ? (await calculateStandings(tournament.id)).map((s) => [s.teamId, s.rank] as const) : []
  );

  // Top scorer of each team over the whole tournament.
  const goals = await prisma.matchEvent.groupBy({
    by: ['teamId', 'playerId'],
    where: {
      match: { tournamentId: tournament.id },
      eventType: { in: [MatchEventType.GOAL, MatchEventType.PENALTY_GOAL] },
      playerId: { not: null },
    },
    _count: { _all: true },
  });
  const scorerIds = Array.from(new Set(goals.map((g) => g.playerId!)));
  const scorerNames = new Map(
    (await prisma.player.findMany({ where: { id: { in: scorerIds } }, select: { id: true, name: true } })).map((p) => [
      p.id,
      p.name,
    ])
  );

  const rows: Prisma.UserRoomResultCreateManyInput[] = [];
  for (const team of room.teams) {
    const own = matches.filter((m) => m.homeTeamId === team.id || m.awayTeamId === team.id);
    let won = 0,
      drawn = 0,
      lost = 0,
      goalsFor = 0,
      goalsAgainst = 0;
    for (const m of own) {
      const home = m.homeTeamId === team.id;
      const scored = home ? m.homeScore : m.awayScore;
      const conceded = home ? m.awayScore : m.homeScore;
      goalsFor += scored;
      goalsAgainst += conceded;
      if (scored > conceded) won++;
      else if (scored < conceded) lost++;
      else drawn++; // a shoot-out decides who goes through, but the match itself is a draw
    }

    let place: number | null = null;
    let finish = 'Did not play';
    if (team.id === tournament.championTeamId) {
      place = 1;
      finish = 'Champion';
    } else if (playing.has(team.id)) {
      const lastKnockout = own
        .filter((m) => m.stage !== 'LEAGUE')
        .sort((a, b) => b.roundNumber - a.roundNumber)[0];
      if (lastKnockout && determineMatchWinner(lastKnockout) !== team.id) {
        ({ place, finish } = knockedOut(lastKnockout.stage));
      } else if (leagueRank.has(team.id)) {
        place = leagueRank.get(team.id)!;
        finish = `${ordinal(place)} in the league`;
      }
    }

    const best = team.purchases.reduce<(typeof team.purchases)[number] | null>(
      (top, p) => (!top || p.price > top.price ? p : top),
      null
    );
    const scorer = goals
      .filter((g) => g.teamId === team.id && scorerNames.has(g.playerId!))
      .sort((a, b) => b._count._all - a._count._all)[0];

    const userIds = new Set([team.captainId, ...team.members.map((m) => m.userId)]);
    for (const userId of Array.from(userIds)) {
      rows.push({
        userId,
        roomId: room.id,
        roomCode: room.code,
        roomName: room.name,
        teamName: team.name,
        format: tournament.format,
        place,
        finish,
        teamCount: playing.size,
        played: own.length,
        won,
        drawn,
        lost,
        goalsFor,
        goalsAgainst,
        spent: Math.round(team.purchases.reduce((sum, p) => sum + p.price, 0) * 100) / 100,
        squadSize: team._count.squad,
        bestSigning: best?.player.name ?? null,
        bestSigningPrice: best?.price ?? null,
        topScorer: scorer ? scorerNames.get(scorer.playerId!)! : null,
        topScorerGoals: scorer ? scorer._count._all : null,
        finishedAt: tournament.updatedAt,
      });
    }
  }
  if (rows.length === 0) return 0;

  try {
    const { count } = await prisma.userRoomResult.createMany({ data: rows, skipDuplicates: true });
    return count;
  } catch (err) {
    if (isMissingTable(err)) throw new RoomResultsUnavailableError();
    throw err;
  }
}

/**
 * saveRoomResults for callers that must not fail because of it (a tournament finishing, a room
 * being closed): a problem is logged, not thrown.
 */
export async function saveRoomResultsQuietly(roomId: string): Promise<void> {
  try {
    await saveRoomResults(roomId);
  } catch (err) {
    if (err instanceof RoomResultsUnavailableError) return;
    console.error(`[room-results] could not save the results of room ${roomId}:`, err);
  }
}

/**
 * The user's past room results, newest first. Rooms of theirs that finished without a saved
 * result (for example before results were kept) are saved first.
 */
export async function getUserRoomResults(userId: string): Promise<UserRoomResult[]> {
  try {
    const saved = await prisma.userRoomResult.findMany({ where: { userId }, select: { roomId: true } });
    const missing = await prisma.room.findMany({
      where: {
        status: RoomStatus.COMPLETED,
        isDemo: false,
        id: { notIn: saved.map((r) => r.roomId) },
        teams: { some: { OR: [{ captainId: userId }, { members: { some: { userId } } }] } },
      },
      select: { id: true },
    });
    for (const room of missing) await saveRoomResults(room.id);
    return await prisma.userRoomResult.findMany({ where: { userId }, orderBy: { finishedAt: 'desc' }, take: 100 });
  } catch (err) {
    if (isMissingTable(err)) throw new RoomResultsUnavailableError();
    throw err;
  }
}

