import { prisma } from '@/lib/prisma';
import {
  TournamentFormat,
  TournamentStatus,
  MatchStatus,
  RoomStatus,
  Prisma,
} from '@prisma/client';
import { TournamentSnapshot, MatchDetailItem } from './types';
import { checkTournamentReadiness, isTeamReadyForTournament, TournamentError } from './readiness.service';
import {
  generateLeagueFixtures,
  generateKnockoutFixtures,
  resolveBracket,
  ScheduledMatchItem,
  seedByRating,
} from './fixture-generator.service';
import { calculateStandings, getTopPerformers } from './standings.service';
import { getTournamentBracket, determineMatchWinner } from './bracket.service';
import { resolveRoom } from '@/modules/trading/trading-window.service';
import { getLiveMatch } from './live-match.store';
import { saveRoomResultsQuietly } from '@/modules/users/room-results';

/** Refusal for every way of starting or playing the tournament by hand (routes and socket). */
export const TOURNAMENT_IS_AUTOMATIC =
  'The tournament starts automatically when squad submission ends and plays one match at a time. It cannot be started or played by hand.';

/**
 * Initializes a new tournament for a room.
 */
export async function initializeTournament(
  adminUserId: string,
  roomCodeOrId: string,
  /**
   * skipTeamsWithoutLineup (automatic phases): teams without a locked legal eleven sit the
   * tournament out instead of blocking it; at least two teams must be able to play.
   */
  options: { skipTeamsWithoutLineup?: boolean } = {}
): Promise<TournamentSnapshot> {
  const room = await resolveRoom(roomCodeOrId);

  if (room.adminId !== adminUserId) {
    throw new TournamentError('Only the room administrator can initialize the tournament');
  }

  // 1. Run readiness check
  const readiness = await checkTournamentReadiness(room.id);
  if (options.skipTeamsWithoutLineup) {
    const readyTeams = readiness.teams.filter((t) => t.isLocked && t.isValid && t.playerCount === 11).length;
    const blocking = [...readiness.roomIssues];
    if (readyTeams < 2) blocking.push(`At least 2 teams with a locked legal eleven are required (current: ${readyTeams})`);
    if (blocking.length > 0) {
      throw new TournamentError(`Tournament is not ready: ${blocking.join('; ')}`);
    }
  } else if (!readiness.isReady) {
    throw new TournamentError(`Tournament is not ready: ${readiness.issues.join('; ')}`);
  }

  await prisma.$transaction(
    async (tx) => {
      // One initialization at a time per room: a second (double-clicked) request waits here
      // and then finds the tournament the first one created.
      await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${room.id} FOR NO KEY UPDATE`;

      // 2. Check if a tournament already exists
      const existingTournament = await tx.tournament.findFirst({ where: { roomId: room.id } });
      if (existingTournament) {
        if (existingTournament.status !== TournamentStatus.NOT_STARTED) {
          return;
        }
        // Delete unstarted tournament to re-initialize fresh
        await tx.tournament.delete({ where: { id: existingTournament.id } });
      }

      const fullRoom = await tx.room.findUnique({
        where: { id: room.id },
        include: { settings: true },
      });
      const format = fullRoom?.settings?.tournamentFormat ?? TournamentFormat.LEAGUE_PLAYOFF;

      // 3. Load the teams that play (a locked legal eleven) and their lineup ratings
      const teamsWithLineup = (
        await tx.team.findMany({
          where: { roomId: room.id },
          include: { finalLineup: true },
        })
      ).filter(isTeamReadyForTournament);
      const teamInputs = teamsWithLineup.map((t) => ({
        id: t.id,
        name: t.name,
        averageRating: t.finalLineup?.averageRating ?? 75,
      }));

      // 4. Generate fixtures based on tournament format
      let totalRounds = 1;
      let initialMatches: ScheduledMatchItem[] = [];
      if (format === TournamentFormat.KNOCKOUT) {
        const knockout = generateKnockoutFixtures(teamInputs);
        initialMatches = knockout.initialMatches;
        totalRounds = Math.max(1, knockout.totalRounds);
      } else {
        // LEAGUE, and the league stage of LEAGUE_PLAYOFF
        initialMatches = generateLeagueFixtures(teamInputs);
        const leagueRounds = Math.max(...initialMatches.map((f) => f.roundNumber), 1);
        totalRounds =
          format === TournamentFormat.LEAGUE_PLAYOFF ? leagueRounds + (teamInputs.length >= 4 ? 2 : 1) : leagueRounds;
      }

      // 5. Create Tournament & Matches
      const tourney = await tx.tournament.create({
        data: {
          roomId: room.id,
          format,
          status: TournamentStatus.IN_PROGRESS,
          currentRound: 1,
          totalRounds,
        },
      });
      if (initialMatches.length > 0) {
        await tx.match.createMany({
          data: initialMatches.map((m) => ({
            tournamentId: tourney.id,
            roundNumber: m.roundNumber,
            matchOrder: m.matchOrder,
            stage: m.stage,
            homeTeamId: m.homeTeamId,
            awayTeamId: m.awayTeamId,
            status: MatchStatus.SCHEDULED,
          })),
        });
      }

      // Update room status to TOURNAMENT
      await tx.room.update({
        where: { id: room.id },
        data: { status: RoomStatus.TOURNAMENT },
      });
    },
    { timeout: 20000, maxWait: 10000 }
  );

  return getTournamentSnapshot(room.id);
}

type Tx = Prisma.TransactionClient;

/**
 * Creates every knockout match whose two teams are now known and returns the champion once
 * the final is decided. Existing matches are found by round and teams, so tournaments
 * created before brackets were resolved this way continue correctly.
 */
async function advanceKnockoutBracket(
  tx: Tx,
  tournamentId: string,
  knockoutMatches: Array<{
    roundNumber: number;
    homeTeamId: string;
    awayTeamId: string;
    homeScore: number;
    awayScore: number;
    homePenaltyScore: number | null;
    awayPenaltyScore: number | null;
    status: MatchStatus;
  }>,
  seededTeamIds: string[],
  options: { firstRound?: number; playoff?: boolean }
): Promise<string | null> {
  const find = (round: number, a: string, b: string) =>
    knockoutMatches.find(
      (m) =>
        m.roundNumber === round &&
        ((m.homeTeamId === a && m.awayTeamId === b) || (m.homeTeamId === b && m.awayTeamId === a))
    );
  const bracket = resolveBracket(
    seededTeamIds,
    (round, a, b) => {
      const m = find(round, a, b);
      return m && m.status === MatchStatus.SIMULATED ? determineMatchWinner(m) : undefined;
    },
    options
  );
  const toCreate = bracket.matches.filter((m) => !find(m.roundNumber, m.homeTeamId, m.awayTeamId));
  if (toCreate.length > 0) {
    await tx.match.createMany({
      data: toCreate.map((m) => ({
        tournamentId,
        roundNumber: m.roundNumber,
        matchOrder: m.matchOrder,
        stage: m.stage,
        homeTeamId: m.homeTeamId,
        awayTeamId: m.awayTeamId,
        status: MatchStatus.SCHEDULED,
      })),
    });
  }
  // The current round is the earliest one with a match still to play.
  const nextToPlay = await tx.match.findFirst({
    where: { tournamentId, status: MatchStatus.SCHEDULED },
    orderBy: { roundNumber: 'asc' },
    select: { roundNumber: true },
  });
  const lastRound = (options.firstRound ?? 1) + bracket.totalRounds - 1;
  await tx.tournament.update({
    where: { id: tournamentId },
    data: {
      ...(nextToPlay ? { currentRound: nextToPlay.roundNumber } : {}),
      totalRounds: Math.max(lastRound, 1),
    },
  });
  return bracket.championId;
}

/** Crowns the champion and finishes the room. Returns the room's id. */
async function completeTournament(tx: Tx, tournamentId: string, roomId: string, championId: string | null) {
  await tx.tournament.update({
    where: { id: tournamentId },
    data: { status: TournamentStatus.COMPLETED, championTeamId: championId },
  });
  await tx.room.update({ where: { id: roomId }, data: { status: RoomStatus.COMPLETED } });
  return roomId;
}

/**
 * Checks tournament progress, schedules the next knockout/playoff matches whose teams are
 * known, and crowns the champion upon completion. Runs under a lock on the tournament row,
 * so two matches finishing at the same moment cannot both create the next round.
 */
export async function checkAndAdvanceTournament(tournamentId: string) {
  let finishedRoomId: string | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Tournament" WHERE "id" = ${tournamentId} FOR UPDATE`;
      const tournament = await tx.tournament.findUnique({
        where: { id: tournamentId },
        include: {
          room: { include: { teams: { include: { finalLineup: true } } } },
          matches: { orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }] },
        },
      });

      if (!tournament || tournament.status === TournamentStatus.COMPLETED) {
        return;
      }

      const leagueMatches = tournament.matches.filter((m) => m.stage === 'LEAGUE');
      const knockoutMatches = tournament.matches.filter((m) => m.stage !== 'LEAGUE');

      // Case 1: LEAGUE Format
      if (tournament.format === TournamentFormat.LEAGUE) {
        const allMatchesSimulated =
          tournament.matches.length > 0 && tournament.matches.every((m) => m.status === MatchStatus.SIMULATED);
        if (allMatchesSimulated) {
          const standings = await calculateStandings(tournament.id);
          finishedRoomId = await completeTournament(tx, tournament.id, tournament.roomId, standings[0]?.teamId ?? null);
        }
        return;
      }

      // Case 2: KNOCKOUT Format (seeded by lineup rating, exactly as at initialization)
      if (tournament.format === TournamentFormat.KNOCKOUT) {
        // The same teams as at initialization: those with a locked legal eleven.
        const seeded = seedByRating(
          tournament.room.teams
            .filter(isTeamReadyForTournament)
            .map((t) => ({ id: t.id, averageRating: t.finalLineup?.averageRating ?? 75 }))
        ).map((t) => t.id);
        const championId = await advanceKnockoutBracket(tx, tournament.id, knockoutMatches, seeded, {});
        if (championId) finishedRoomId = await completeTournament(tx, tournament.id, tournament.roomId, championId);
        return;
      }

      // Case 3: LEAGUE_PLAYOFF Format: once the league is finished, the top four (or two)
      // play a knockout seeded by the final table.
      if (tournament.format === TournamentFormat.LEAGUE_PLAYOFF) {
        const allLeagueSimulated =
          leagueMatches.length > 0 && leagueMatches.every((m) => m.status === MatchStatus.SIMULATED);
        if (!allLeagueSimulated) return;
        const standings = await calculateStandings(tournament.id);
        const qualifiers = standings.slice(0, standings.length >= 4 ? 4 : 2).map((s) => s.teamId);
        const firstRound = Math.max(...leagueMatches.map((m) => m.roundNumber)) + 1;
        const championId = await advanceKnockoutBracket(tx, tournament.id, knockoutMatches, qualifiers, {
          firstRound,
          playoff: true,
        });
        if (championId) finishedRoomId = await completeTournament(tx, tournament.id, tournament.roomId, championId);
      }
    },
    { timeout: 20000, maxWait: 10000 }
  );
  // Every member's result, kept after the room is closed (outside the transaction: a problem
  // saving it must not undo the finish).
  if (finishedRoomId) await saveRoomResultsQuietly(finishedRoomId);
}

/**
 * Retrieves a full snapshot of the tournament including standings, bracket, top performers, and champion.
 */
export async function getTournamentSnapshot(roomCodeOrId: string): Promise<TournamentSnapshot> {
  const room = await resolveRoom(roomCodeOrId);
  const tournament = await prisma.tournament.findFirst({
    where: { roomId: room.id },
    include: {
      championTeam: true,
      matches: {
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
        orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
      },
    },
  });

  if (!tournament) {
    const fullRoom = await prisma.room.findUnique({
      where: { id: room.id },
      include: { settings: true },
    });
    // Return empty placeholder snapshot
    return {
      id: '',
      roomId: room.id,
      roomName: room.name,
      roomCode: room.code,
      format: fullRoom?.settings?.tournamentFormat ?? TournamentFormat.LEAGUE_PLAYOFF,
      status: TournamentStatus.NOT_STARTED,
      currentRound: 0,
      totalRounds: 0,
      championTeamId: null,
      championTeamName: null,
      championTeamBadge: null,
      standings: [],
      matches: [],
      topScorers: [],
      topAssists: [],
      topRated: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  // Load standings & top performers
  const [standings, topPerformers, bracket] = await Promise.all([
    calculateStandings(tournament.id),
    getTopPerformers(tournament.id),
    getTournamentBracket(tournament.id),
  ]);

  const matches: MatchDetailItem[] = tournament.matches.map((m) => {
    const winnerId = determineMatchWinner(m);
    return {
      id: m.id,
      tournamentId: m.tournamentId,
      roundNumber: m.roundNumber,
      matchOrder: m.matchOrder,
      stage: m.stage,
      homeTeamId: m.homeTeamId,
      homeTeamName: m.homeTeam.name,
      homeTeamBadge: m.homeTeam.badge,
      awayTeamId: m.awayTeamId,
      awayTeamName: m.awayTeam.name,
      awayTeamBadge: m.awayTeam.badge,
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      homePenaltyScore: m.homePenaltyScore,
      awayPenaltyScore: m.awayPenaltyScore,
      status: m.status,
      seed: m.seed,
      reportText: m.reportText,
      mvpPlayerId: m.mvpPlayerId,
      mvpPlayerName: m.mvpPlayer?.name ?? null,
      simulatedAt: m.simulatedAt,
      createdAt: m.createdAt,
      events: m.events.map((e) => ({
        id: e.id,
        minute: e.minute,
        eventType: e.eventType,
        teamId: e.teamId,
        teamName: e.teamId === m.homeTeamId ? m.homeTeam.name : m.awayTeam.name,
        playerId: e.playerId,
        playerName: e.player?.name ?? null,
        playerPhotoUrl: e.player?.photoUrl ?? null,
        assistPlayerId: e.assistPlayerId,
        assistPlayerName: e.assistPlayer?.name ?? null,
        description: e.description,
      })),
      statistics: m.statistics
        ? {
            homePossession: m.statistics.homePossession,
            awayPossession: m.statistics.awayPossession,
            homeShots: m.statistics.homeShots,
            awayShots: m.statistics.awayShots,
            homeShotsOnTarget: m.statistics.homeShotsOnTarget,
            awayShotsOnTarget: m.statistics.awayShotsOnTarget,
            homeFouls: m.statistics.homeFouls,
            awayFouls: m.statistics.awayFouls,
            homeCorners: m.statistics.homeCorners,
            awayCorners: m.statistics.awayCorners,
            homeOffsides: m.statistics.homeOffsides,
            awayOffsides: m.statistics.awayOffsides,
            homeYellowCards: m.statistics.homeYellowCards,
            awayYellowCards: m.statistics.awayYellowCards,
            homeRedCards: m.statistics.homeRedCards,
            awayRedCards: m.statistics.awayRedCards,
            homeSaves: m.statistics.homeSaves,
            awaySaves: m.statistics.awaySaves,
          }
        : null,
      winnerTeamId: winnerId,
    };
  });

  return {
    id: tournament.id,
    roomId: room.id,
    roomName: room.name,
    roomCode: room.code,
    format: tournament.format,
    status: tournament.status,
    currentRound: tournament.currentRound,
    totalRounds: tournament.totalRounds,
    championTeamId: tournament.championTeamId,
    championTeamName: tournament.championTeam?.name ?? null,
    championTeamBadge: tournament.championTeam?.badge ?? null,
    standings,
    matches,
    bracket: bracket.length > 0 ? bracket : undefined,
    topScorers: topPerformers.topScorers,
    topAssists: topPerformers.topAssists,
    topRated: topPerformers.topRated,
    live: liveFor(room.id, matches),
    createdAt: tournament.createdAt,
    updatedAt: tournament.updatedAt,
  };
}

/** The room's live match, when it is one of this tournament's matches still to be saved. */
function liveFor(roomId: string, matches: MatchDetailItem[]) {
  const live = getLiveMatch(roomId);
  if (!live) return null;
  const match = matches.find((m) => m.id === live.matchId);
  return match && match.status === MatchStatus.SCHEDULED ? live : null;
}
