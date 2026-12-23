import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { MatchEventType, MatchStatus, RoomStatus, TournamentFormat, TournamentStatus } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { deleteRoom } from '../src/modules/rooms/service';
import { checkAndAdvanceTournament } from '../src/modules/tournament/tournament-lifecycle.service';
import { getUserRoomResults, saveRoomResults } from '../src/modules/users/room-results';
import { GET } from '../src/app/api/users/results/route';

/**
 * Past room results: saved for every member when a room's tournament ends, kept after the room
 * is closed, and listed only to their owner.
 */
describe('Room results', () => {
  const stamp = Date.now().toString().slice(-7);
  const users: Array<{ id: string; token: string }> = [];
  const roomIds: string[] = [];
  let players: Array<{ id: string; name: string }> = [];

  const code = () => Math.random().toString(36).slice(2, 8).toUpperCase();

  /** A room with one team per captain (team 0 also has users[4] as a member). */
  async function makeRoom(name: string, captains: number[], extra: { isDemo?: boolean } = {}) {
    const room = await prisma.room.create({
      data: { code: code(), name: `${name} ${stamp}`, adminId: users[0].id, status: RoomStatus.TOURNAMENT, ...extra },
    });
    roomIds.push(room.id);
    const teams = [];
    for (let i = 0; i < captains.length; i++) {
      const c = captains[i];
      const team = await prisma.team.create({
        data: { roomId: room.id, name: `Team ${i + 1} ${stamp}`, purse: 100, captainId: users[c].id },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, userId: users[c].id, role: 'CAPTAIN' } });
      teams.push(team);
    }
    await prisma.teamMember.create({ data: { teamId: teams[0].id, userId: users[4].id } });
    return { room, teams };
  }

  async function play(tournamentId: string, homeTeamId: string, awayTeamId: string, score: [number, number], stage = 'LEAGUE', roundNumber = 1) {
    return prisma.match.create({
      data: {
        tournamentId,
        roundNumber,
        matchOrder: 1,
        stage,
        homeTeamId,
        awayTeamId,
        homeScore: score[0],
        awayScore: score[1],
        status: MatchStatus.SIMULATED,
      },
    });
  }

  /** Simulates the scheduled knockout matches: the home side wins 2-1. */
  async function playScheduled(tournamentId: string) {
    const scheduled = await prisma.match.findMany({ where: { tournamentId, status: MatchStatus.SCHEDULED } });
    for (const m of scheduled) {
      await prisma.match.update({ where: { id: m.id }, data: { homeScore: 2, awayScore: 1, status: MatchStatus.SIMULATED } });
    }
    return scheduled;
  }

  const request = (token?: string) =>
    new NextRequest('http://localhost/api/users/results', { headers: token ? { cookie: `arena_token=${token}` } : {} });

  beforeAll(async () => {
    for (let i = 0; i < 5; i++) {
      const res = await registerUser({ email: `rres${i}_${stamp}@arena.test`, username: `rres${i}${stamp}`, password: 'Password123!' });
      users.push({ id: res.user.id, token: res.token });
    }
    players = await prisma.player.findMany({ take: 3, orderBy: { id: 'asc' }, select: { id: true, name: true } });
  });

  afterAll(async () => {
    const ids = users.map((u) => u.id);
    if (roomIds.length) await prisma.room.deleteMany({ where: { id: { in: roomIds } } });
    if (ids.length) {
      await prisma.userRoomResult.deleteMany({ where: { userId: { in: ids } } });
      await prisma.session.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('saves every member\'s league result when the tournament ends', async () => {
    const { room, teams } = await makeRoom('League Room', [0, 1, 2, 3]);
    const [a, b, c, d] = teams;
    // Team 1 bought two players; Team 4 has no eleven and sits the tournament out.
    await prisma.playerPurchase.createMany({
      data: [
        { roomId: room.id, teamId: a.id, playerId: players[0].id, price: 12.5, roundNumber: 1 },
        { roomId: room.id, teamId: a.id, playerId: players[1].id, price: 4, roundNumber: 1 },
      ],
    });
    await prisma.squad.createMany({
      data: [
        { teamId: a.id, playerId: players[0].id, purchasePrice: 12.5 },
        { teamId: a.id, playerId: players[1].id, purchasePrice: 4 },
      ],
    });
    const t = await prisma.tournament.create({
      data: { roomId: room.id, format: TournamentFormat.LEAGUE, status: TournamentStatus.IN_PROGRESS },
    });
    const m1 = await play(t.id, a.id, b.id, [3, 1]);
    await play(t.id, b.id, c.id, [2, 2]);
    await play(t.id, c.id, a.id, [0, 1]);
    await prisma.matchEvent.createMany({
      data: [
        { matchId: m1.id, minute: 10, eventType: MatchEventType.GOAL, teamId: a.id, playerId: players[0].id, description: 'Goal' },
        { matchId: m1.id, minute: 30, eventType: MatchEventType.PENALTY_GOAL, teamId: a.id, playerId: players[0].id, description: 'Penalty' },
        { matchId: m1.id, minute: 50, eventType: MatchEventType.GOAL, teamId: a.id, playerId: players[1].id, description: 'Goal' },
      ],
    });

    await checkAndAdvanceTournament(t.id);

    expect((await prisma.room.findUnique({ where: { id: room.id } }))!.status).toBe(RoomStatus.COMPLETED);
    const rows = await prisma.userRoomResult.findMany({ where: { roomId: room.id } });
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    expect(rows).toHaveLength(5); // four captains + Team 1's second member

    const champ = byUser.get(users[0].id)!;
    expect(champ).toMatchObject({
      teamName: a.name,
      roomName: room.name,
      roomCode: room.code,
      format: TournamentFormat.LEAGUE,
      place: 1,
      finish: 'Champion',
      teamCount: 3,
      played: 2,
      won: 2,
      drawn: 0,
      lost: 0,
      goalsFor: 4,
      goalsAgainst: 1,
      spent: 16.5,
      squadSize: 2,
      bestSigning: players[0].name,
      bestSigningPrice: 12.5,
      topScorer: players[0].name,
      topScorerGoals: 2,
    });
    expect(byUser.get(users[4].id)).toMatchObject({ teamName: a.name, place: 1, finish: 'Champion' });
    expect(byUser.get(users[1].id)).toMatchObject({ place: 3, finish: '3rd in the league', won: 0, drawn: 1, lost: 1 });
    expect(byUser.get(users[2].id)).toMatchObject({ place: 2, finish: '2nd in the league', topScorer: null, bestSigning: null });
    expect(byUser.get(users[3].id)).toMatchObject({ teamName: d.name, place: null, finish: 'Did not play', played: 0 });

    // Saving again changes nothing.
    expect(await saveRoomResults(room.id)).toBe(0);
    expect(await prisma.userRoomResult.count({ where: { roomId: room.id } })).toBe(5);
  });

  it('places playoff teams by how far they went', async () => {
    const { room, teams } = await makeRoom('Playoff Room', [0, 1, 2, 3]);
    const [a, b, c, d] = teams;
    const t = await prisma.tournament.create({
      data: { roomId: room.id, format: TournamentFormat.LEAGUE_PLAYOFF, status: TournamentStatus.IN_PROGRESS },
    });
    // League table: a 9, b 6, c 3, d 0 points.
    await play(t.id, a.id, b.id, [1, 0]);
    await play(t.id, a.id, c.id, [1, 0]);
    await play(t.id, a.id, d.id, [1, 0]);
    await play(t.id, b.id, c.id, [1, 0]);
    await play(t.id, b.id, d.id, [1, 0]);
    await play(t.id, c.id, d.id, [1, 0]);

    await checkAndAdvanceTournament(t.id); // league done: semi-finals are drawn
    const semis = await playScheduled(t.id);
    expect(semis.map((m) => m.stage)).toEqual(['PLAYOFF_SEMI', 'PLAYOFF_SEMI']);
    await checkAndAdvanceTournament(t.id); // the final is drawn
    const [final] = await playScheduled(t.id);
    expect(final.stage).toBe('PLAYOFF_FINAL');
    await checkAndAdvanceTournament(t.id); // champion crowned, results saved

    const champion = (await prisma.tournament.findUnique({ where: { id: t.id } }))!.championTeamId;
    expect(champion).toBe(final.homeTeamId);
    const rows = await prisma.userRoomResult.findMany({ where: { roomId: room.id } });
    const byTeam = new Map(rows.map((r) => [r.teamName, r]));
    const nameOf = (id: string) => teams.find((x) => x.id === id)!.name;
    expect(byTeam.get(nameOf(final.homeTeamId))).toMatchObject({ place: 1, finish: 'Champion' });
    expect(byTeam.get(nameOf(final.awayTeamId))).toMatchObject({ place: 2, finish: 'Runner-up' });
    const semiLosers = semis.map((m) => nameOf(m.awayTeamId));
    for (const n of semiLosers) expect(byTeam.get(n)).toMatchObject({ place: 3, finish: 'Semi-finals' });
    expect(rows.every((r) => r.format === TournamentFormat.LEAGUE_PLAYOFF && r.teamCount === 4)).toBe(true);
    expect([a, b, c, d].every((x) => byTeam.has(x.name))).toBe(true);
  });

  it('keeps the results after the room is closed', async () => {
    const roomId = roomIds[0];
    const before = await prisma.userRoomResult.count({ where: { roomId } });
    const room = (await prisma.room.findUnique({ where: { id: roomId } }))!;
    await deleteRoom(users[0].id, room.code);
    expect(await prisma.room.findUnique({ where: { id: roomId } })).toBeNull();
    expect(await prisma.userRoomResult.count({ where: { roomId } })).toBe(before);
  });

  it('saves a finished room that has no results yet when the room is closed or the list is opened', async () => {
    // Finished, but its results were never saved (e.g. it ended before results were kept).
    const closing = await makeRoom('Closed Unsaved', [0, 1]);
    const t1 = await prisma.tournament.create({
      data: { roomId: closing.room.id, format: TournamentFormat.KNOCKOUT, status: TournamentStatus.COMPLETED, championTeamId: closing.teams[1].id },
    });
    await play(t1.id, closing.teams[1].id, closing.teams[0].id, [2, 0], 'FINAL');
    await prisma.room.update({ where: { id: closing.room.id }, data: { status: RoomStatus.COMPLETED } });
    await deleteRoom(users[0].id, closing.room.code);
    expect(await prisma.userRoomResult.findFirst({ where: { roomId: closing.room.id, userId: users[0].id } })).toMatchObject({
      place: 2,
      finish: 'Runner-up',
    });

    const listed = await makeRoom('Listed Unsaved', [2, 3]);
    const t2 = await prisma.tournament.create({
      data: { roomId: listed.room.id, format: TournamentFormat.KNOCKOUT, status: TournamentStatus.COMPLETED, championTeamId: listed.teams[0].id },
    });
    await play(t2.id, listed.teams[0].id, listed.teams[1].id, [1, 0], 'FINAL');
    await prisma.room.update({ where: { id: listed.room.id }, data: { status: RoomStatus.COMPLETED } });
    const mine = await getUserRoomResults(users[2].id);
    expect(mine.find((r) => r.roomId === listed.room.id)).toMatchObject({ place: 1, finish: 'Champion' });
  });

  it('saves nothing for unfinished rooms or practice rooms', async () => {
    const open = await makeRoom('Unfinished', [0, 1]);
    await prisma.tournament.create({ data: { roomId: open.room.id, format: TournamentFormat.LEAGUE, status: TournamentStatus.IN_PROGRESS } });
    expect(await saveRoomResults(open.room.id)).toBe(0);

    const demo = await makeRoom('Practice', [0, 1], { isDemo: true });
    const t = await prisma.tournament.create({
      data: { roomId: demo.room.id, format: TournamentFormat.KNOCKOUT, status: TournamentStatus.COMPLETED, championTeamId: demo.teams[0].id },
    });
    await play(t.id, demo.teams[0].id, demo.teams[1].id, [1, 0], 'FINAL');
    expect(await saveRoomResults(demo.room.id)).toBe(0);
    expect(await prisma.userRoomResult.count({ where: { roomId: { in: [open.room.id, demo.room.id] } } })).toBe(0);
  });

  it('lists only the signed-in user\'s own results, newest first', async () => {
    expect((await GET(request())).status).toBe(401);

    const res = await GET(request(users[4].token));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    // users[4] is a member of Team 1 in every room made here: the four finished ones are listed,
    // the unfinished and practice rooms are not, and nobody else's rows are included.
    const names = body.results.map((r: { roomName: string }) => r.roomName).sort();
    expect(names).toEqual(
      [`Closed Unsaved ${stamp}`, `League Room ${stamp}`, `Listed Unsaved ${stamp}`, `Playoff Room ${stamp}`].sort()
    );
    expect(body.results).toHaveLength(await prisma.userRoomResult.count({ where: { userId: users[4].id } }));
    expect(body.results.every((r: Record<string, unknown>) => !('userId' in r))).toBe(true);
    const times = body.results.map((r: { finishedAt: string }) => Date.parse(r.finishedAt));
    expect([...times].sort((x, y) => y - x)).toEqual(times);
  });

  it('removes a user\'s results with the user', async () => {
    const extra = await registerUser({ email: `rres9_${stamp}@arena.test`, username: `rres9${stamp}`, password: 'Password123!' });
    await prisma.userRoomResult.create({
      data: {
        userId: extra.user.id, roomId: 'gone', roomCode: 'GONE00', roomName: 'Gone', teamName: 'Gone FC',
        format: TournamentFormat.LEAGUE, place: 1, finish: 'Champion', teamCount: 2, played: 1, won: 1, drawn: 0,
        lost: 0, goalsFor: 1, goalsAgainst: 0, spent: 0, squadSize: 0, finishedAt: new Date(),
      },
    });
    await prisma.session.deleteMany({ where: { userId: extra.user.id } });
    await prisma.user.delete({ where: { id: extra.user.id } });
    expect(await prisma.userRoomResult.count({ where: { userId: extra.user.id } })).toBe(0);
  });
});
