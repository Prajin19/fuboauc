import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import {
  bracketSeedOrder,
  generateKnockoutFixtures,
  resolveBracket,
} from '../src/modules/tournament/fixture-generator.service';
import { getStageName, getTournamentBracket } from '../src/modules/tournament/bracket.service';
import { initializeTournament } from '../src/modules/tournament/tournament-lifecycle.service';
import { simulateAllMatches, simulateMatch } from '../src/modules/simulation/match-simulator.service';
import { FORMATIONS_MAP, isSlotCompatible } from '../src/modules/lineup/formation.service';
import { submitFinalLineup, lockTeamLineup } from '../src/modules/lineup/lineup.service';
import {
  AcquisitionType,
  Formation,
  MatchStatus,
  RoomStatus,
  TournamentFormat,
  TournamentStatus,
} from '@prisma/client';

/**
 * Knockout brackets for any number of teams (byes to the top seeds), playoffs, and
 * advancement that cannot create a round twice. Test DB only.
 */

describe('bracket resolution (pure)', () => {
  it('uses the standard seed order', () => {
    expect(bracketSeedOrder(2)).toEqual([1, 2]);
    expect(bracketSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(bracketSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(bracketSeedOrder(16)).toEqual([1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]);
  });

  it('every team count from 2 to 20: everyone plays, N-1 matches, nobody twice in a round, one champion', () => {
    for (let n = 2; n <= 20; n++) {
      const teams = Array.from({ length: n }, (_, i) => `T${i + 1}`);
      const seed = (id: string) => Number(id.slice(1));
      // The better seed always wins.
      const result = resolveBracket(teams, (_round, a, b) => (seed(a) < seed(b) ? a : b));
      expect(result.championId).toBe('T1');
      expect(result.matches).toHaveLength(n - 1);
      expect(result.totalRounds).toBe(Math.ceil(Math.log2(n)));
      const played = new Set(result.matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
      expect(played.size).toBe(n);
      const byRound = new Map<number, string[]>();
      for (const m of result.matches) {
        byRound.set(m.roundNumber, [...(byRound.get(m.roundNumber) ?? []), m.homeTeamId, m.awayTeamId]);
        expect(seed(m.homeTeamId)).toBeLessThan(seed(m.awayTeamId)); // better seed at home
      }
      for (const ids of Array.from(byRound.values())) expect(new Set(ids).size).toBe(ids.length);
      const final = result.matches[result.matches.length - 1];
      expect(final.stage).toBe('FINAL');
    }
  });

  it('three teams: the top seed waits for the 2 v 3 winner in the final', () => {
    const r = resolveBracket(['A', 'B', 'C'], (_r, a, b) => (a === 'C' || b === 'C' ? 'C' : undefined));
    expect(r.matches).toEqual([
      { roundNumber: 1, matchOrder: 2, stage: 'SEMI_FINAL', homeTeamId: 'B', awayTeamId: 'C' },
      { roundNumber: 2, matchOrder: 1, stage: 'FINAL', homeTeamId: 'A', awayTeamId: 'C' },
    ]);
  });

  it('six teams: seeds 1 and 2 get byes into the semi-finals', () => {
    const r = resolveBracket(['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
    expect(r.matches.map((m) => `${m.stage} ${m.homeTeamId}-${m.awayTeamId}`)).toEqual([
      'QUARTER_FINAL S4-S5',
      'QUARTER_FINAL S3-S6',
    ]);
    const after = resolveBracket(['S1', 'S2', 'S3', 'S4', 'S5', 'S6'], (round, a, b) =>
      round === 1 ? (a < b ? a : b) : undefined
    );
    expect(after.matches.filter((m) => m.stage === 'SEMI_FINAL').map((m) => `${m.homeTeamId}-${m.awayTeamId}`)).toEqual([
      'S1-S4',
      'S2-S3',
    ]);
  });

  it('five teams: a later match between two bye teams is known straight away', () => {
    const r = resolveBracket(['A', 'B', 'C', 'D', 'E']);
    expect(r.matches.map((m) => `R${m.roundNumber} ${m.homeTeamId}-${m.awayTeamId}`)).toEqual(['R1 D-E', 'R2 B-C']);
  });

  it('playoffs use playoff stage names; knockout fixtures keep 1 v 4 and 2 v 3', () => {
    const p = resolveBracket(['A', 'B', 'C', 'D'], () => undefined, { firstRound: 7, playoff: true });
    expect(p.matches.map((m) => `${m.roundNumber} ${m.stage}`)).toEqual(['7 PLAYOFF_SEMI', '7 PLAYOFF_SEMI']);
    const k = generateKnockoutFixtures([
      { id: 'T4', averageRating: 77 },
      { id: 'T1', averageRating: 88 },
      { id: 'T3', averageRating: 81 },
      { id: 'T2', averageRating: 85 },
    ]);
    expect(k.initialMatches.map((m) => `${m.homeTeamId}-${m.awayTeamId}`)).toEqual(['T1-T4', 'T2-T3']);
    expect(getStageName('ROUND_OF_16')).toBe('Round of 16');
  });
});

// ---------------------------------------------------------------------------------------------
const roomIds: string[] = [];
const userIds: string[] = [];
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
let seq = 0;

afterAll(async () => {
  for (const roomId of roomIds) {
    const tIds = (await prisma.tournament.findMany({ where: { roomId }, select: { id: true } })).map((t) => t.id);
    await prisma.matchEvent.deleteMany({ where: { match: { tournamentId: { in: tIds } } } });
    await prisma.matchStatistics.deleteMany({ where: { match: { tournamentId: { in: tIds } } } });
    await prisma.match.deleteMany({ where: { tournamentId: { in: tIds } } });
    await prisma.tournament.deleteMany({ where: { id: { in: tIds } } });
    await prisma.finalLineupPlayer.deleteMany({ where: { lineup: { team: { roomId } } } });
    await prisma.finalLineup.deleteMany({ where: { team: { roomId } } });
    await prisma.squad.deleteMany({ where: { team: { roomId } } });
    await prisma.teamMember.deleteMany({ where: { team: { roomId } } });
    await prisma.team.deleteMany({ where: { roomId } });
    await prisma.roomMembership.deleteMany({ where: { roomId } });
    await prisma.roomSettings.deleteMany({ where: { roomId } });
    await prisma.room.deleteMany({ where: { id: roomId } });
  }
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

async function rawUser(tag: string) {
  seq++;
  const u = await prisma.user.create({
    data: {
      email: `brk_${tag}_${seq}_${stamp}@fixture.test`,
      username: `brk${tag}${seq}${stamp}`.slice(0, 20),
      passwordHash: 'x',
    },
  });
  userIds.push(u.id);
  return u.id;
}

/** A room past trading with `n` teams, each owning a legal 4-3-3 with a locked lineup. */
async function tournamentRoom(n: number, format: TournamentFormat) {
  const adminId = await rawUser('ad');
  const room = await prisma.room.create({
    data: {
      code: `B${stamp.slice(-4)}${seq}`.slice(0, 10),
      name: `Brackets ${format} ${n}`,
      adminId,
      status: RoomStatus.TRADING,
      maxTeams: 20,
      settings: { create: { tournamentFormat: format } },
      members: { create: [{ userId: adminId, role: 'ADMIN' }] },
    },
  });
  roomIds.push(room.id);
  const catalog = await prisma.player.findMany({ orderBy: [{ overallRating: 'desc' }, { id: 'asc' }] });
  const used = new Set<string>();
  const slots = FORMATIONS_MAP[Formation.F_433].slots;
  const teams: string[] = [];
  for (let i = 0; i < n; i++) {
    const captain = await rawUser(`c${i}`);
    await prisma.roomMembership.create({ data: { roomId: room.id, userId: captain, role: 'MEMBER' } });
    const team = await prisma.team.create({
      data: {
        roomId: room.id,
        name: `Seed ${i + 1} ${stamp}`,
        captainId: captain,
        purse: 0,
        members: { create: [{ userId: captain, role: 'CAPTAIN' }] },
      },
    });
    const own = new Set<string>();
    const assignments = slots.map((s) => {
      const fits = catalog.filter((p) => !own.has(p.id) && isSlotCompatible(s, p));
      // Players no other team holds come first. A big field can run out of them for a slot; a later
      // team then shares one (only the bracket is under test here).
      const unused = fits.filter((p) => !used.has(p.id));
      const pool = unused.length ? unused : fits;
      const pick = pool.find((p) => p.primaryPosition === s.assignedPosition) ?? pool[0];
      used.add(pick.id);
      own.add(pick.id);
      return { slotId: s.slotId, playerId: pick.id };
    });
    await prisma.squad.createMany({
      data: assignments.map((a) => ({ teamId: team.id, playerId: a.playerId, purchasePrice: 1, acquiredVia: AcquisitionType.AUCTION })),
    });
    await submitFinalLineup({ userId: captain, teamId: team.id, formation: Formation.F_433, assignments } as any);
    await lockTeamLineup(adminId, team.id);
    teams.push(team.id);
  }
  return { roomId: room.id, adminId, teams };
}

describe('knockout tournaments of every size finish with a champion', () => {
  for (const n of [3, 5, 6, 7, 9]) {
    it(`${n} teams`, async () => {
      const r = await tournamentRoom(n, TournamentFormat.KNOCKOUT);
      const snap = await initializeTournament(r.adminId, r.roomId);
      await simulateAllMatches(snap.id, r.adminId);
      const t = await prisma.tournament.findUniqueOrThrow({ where: { id: snap.id }, include: { matches: true } });
      expect(t.status).toBe(TournamentStatus.COMPLETED);
      expect(t.championTeamId).not.toBeNull();
      expect(t.matches).toHaveLength(n - 1);
      expect(t.matches.every((m) => m.status === MatchStatus.SIMULATED)).toBe(true);
      expect(t.matches.filter((m) => m.stage === 'FINAL')).toHaveLength(1);
      const played = new Set(t.matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
      expect(played.size).toBe(n);
      const bracket = await getTournamentBracket(snap.id);
      expect(bracket[bracket.length - 1].stage).toBe('FINAL');
    }, 120_000);
  }
});

describe('no duplicate rounds or tournaments from simultaneous requests', () => {
  it('both semi-finals simulated at the same moment create one final', async () => {
    const r = await tournamentRoom(4, TournamentFormat.KNOCKOUT);
    const snap = await initializeTournament(r.adminId, r.roomId);
    const semis = await prisma.match.findMany({ where: { tournamentId: snap.id, stage: 'SEMI_FINAL' } });
    await Promise.all(semis.map((m) => simulateMatch(m.id, r.adminId)));
    expect(await prisma.match.count({ where: { tournamentId: snap.id, stage: 'FINAL' } })).toBe(1);
    await simulateAllMatches(snap.id, r.adminId);
    const t = await prisma.tournament.findUniqueOrThrow({ where: { id: snap.id } });
    expect(t.status).toBe(TournamentStatus.COMPLETED);
  }, 120_000);

  it('league + playoffs: playoff semi-finals simulated at the same moment create one final', async () => {
    const r = await tournamentRoom(4, TournamentFormat.LEAGUE_PLAYOFF);
    const snap = await initializeTournament(r.adminId, r.roomId);
    for (const m of await prisma.match.findMany({ where: { tournamentId: snap.id, stage: 'LEAGUE' }, orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }] })) {
      await simulateMatch(m.id, r.adminId);
    }
    const semis = await prisma.match.findMany({ where: { tournamentId: snap.id, stage: 'PLAYOFF_SEMI' } });
    expect(semis).toHaveLength(2);
    await Promise.all(semis.map((m) => simulateMatch(m.id, r.adminId)));
    expect(await prisma.match.count({ where: { tournamentId: snap.id, stage: 'PLAYOFF_FINAL' } })).toBe(1);
  }, 120_000);

  it('initialize clicked twice at the same moment creates one tournament', async () => {
    const r = await tournamentRoom(4, TournamentFormat.LEAGUE);
    const results = await Promise.allSettled([initializeTournament(r.adminId, r.roomId), initializeTournament(r.adminId, r.roomId)]);
    expect(results.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await prisma.tournament.count({ where: { roomId: r.roomId } })).toBe(1);
    expect(await prisma.match.count({ where: { tournament: { roomId: r.roomId } } })).toBe(6);
  }, 120_000);
});

describe('tournaments created before this fix continue', () => {
  it('a stuck three-team knockout (old layout) reaches its final once advanced', async () => {
    const r = await tournamentRoom(3, TournamentFormat.KNOCKOUT);
    const lineups = await prisma.finalLineup.findMany({ where: { teamId: { in: r.teams } } });
    const rating = new Map(lineups.map((l) => [l.teamId, l.averageRating]));
    const seeded = [...r.teams].sort((a, b) => rating.get(b)! - rating.get(a)! || (a < b ? -1 : 1));
    // The old generator: one semi-final (seed 2 v seed 3, match order 1) and no final, ever.
    const t = await prisma.tournament.create({
      data: { roomId: r.roomId, format: TournamentFormat.KNOCKOUT, status: TournamentStatus.IN_PROGRESS, currentRound: 1, totalRounds: 2 },
    });
    await prisma.room.update({ where: { id: r.roomId }, data: { status: RoomStatus.TOURNAMENT } });
    await prisma.match.create({
      data: { tournamentId: t.id, roundNumber: 1, matchOrder: 1, stage: 'SEMI_FINAL', homeTeamId: seeded[1], awayTeamId: seeded[2] },
    });
    await simulateAllMatches(t.id, r.adminId);
    const done = await prisma.tournament.findUniqueOrThrow({ where: { id: t.id }, include: { matches: true } });
    expect(done.status).toBe(TournamentStatus.COMPLETED);
    const final = done.matches.find((m) => m.stage === 'FINAL')!;
    expect([final.homeTeamId, final.awayTeamId]).toContain(seeded[0]);
  }, 120_000);
});
