import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import {
  RoomVisibility,
  RoomStatus,
  TradingWindowStatus,
  Formation,
  LineupStatus,
  PlayerPosition,
  TournamentFormat,
  TournamentStatus,
  MatchStatus,
  MatchEventType,
} from '@prisma/client';
import {
  checkTournamentReadiness,
  autoLockTeamsLineups,
} from '../src/modules/tournament/readiness.service';
import {
  generateLeagueFixtures,
  generateKnockoutFixtures,
  generatePlayoffSemiFinals,
} from '../src/modules/tournament/fixture-generator.service';
import {
  calculateStandings,
  getTopPerformers,
} from '../src/modules/tournament/standings.service';
import {
  getTournamentBracket,
  determineMatchWinner,
} from '../src/modules/tournament/bracket.service';
import {
  initializeTournament,
  checkAndAdvanceTournament,
  getTournamentSnapshot,
} from '../src/modules/tournament/tournament-lifecycle.service';
import {
  simulateFootballMatch,
  SimTeamInput,
} from '../src/modules/simulation/match-engine.service';
import {
  simulateMatch,
  simulateRound,
  simulateAllMatches,
} from '../src/modules/simulation/match-simulator.service';

describe('Phase 8 — Match Simulation Engine & Tournament System Tests', () => {
  let adminUser: any;
  let regularUser: any;
  let testRoom: any;
  let teamAlpha: any;
  let teamBeta: any;
  let teamGamma: any;
  let teamDelta: any;
  let catalogPlayers: any[] = [];

  beforeAll(async () => {
    // 1. Create test users
    adminUser = await prisma.user.create({
      data: {
        email: `admin-tourney-${Date.now()}@arena.test`,
        username: `admin_tourney_${Date.now()}`,
        passwordHash: 'hashed_pw',
      },
    });

    regularUser = await prisma.user.create({
      data: {
        email: `reg-tourney-${Date.now()}@arena.test`,
        username: `reg_tourney_${Date.now()}`,
        passwordHash: 'hashed_pw',
      },
    });

    // 2. Fetch seeded players from catalog
    catalogPlayers = await prisma.player.findMany({ take: 50 });
    if (catalogPlayers.length < 44) {
      throw new Error(`Insufficient players in database: found ${catalogPlayers.length}, need at least 44`);
    }

    // 3. Create a room in TRADING status (auction complete)
    testRoom = await prisma.room.create({
      data: {
        name: `Tourney Arena ${Date.now()}`,
        code: `TRN${Math.floor(1000 + Math.random() * 9000)}`,
        adminId: adminUser.id,
        visibility: RoomVisibility.PUBLIC,
        status: RoomStatus.TRADING,
        settings: {
          create: {
            tournamentFormat: TournamentFormat.LEAGUE,
          },
        },
        tradingWindow: {
          create: {
            status: TradingWindowStatus.CLOSED,
            durationMinutes: 15,
          },
        },
      },
      include: { settings: true, tradingWindow: true },
    });

    // 4. Create 4 teams in the room
    teamAlpha = await prisma.team.create({
      data: {
        name: `Alpha FC ${Date.now()}`,
        roomId: testRoom.id,
        captainId: adminUser.id,
        purse: 100.0,
      },
    });

    teamBeta = await prisma.team.create({
      data: {
        name: `Beta United ${Date.now()}`,
        roomId: testRoom.id,
        captainId: regularUser.id,
        purse: 100.0,
      },
    });

    teamGamma = await prisma.team.create({
      data: {
        name: `Gamma City ${Date.now()}`,
        roomId: testRoom.id,
        captainId: adminUser.id,
        purse: 100.0,
      },
    });

    teamDelta = await prisma.team.create({
      data: {
        name: `Delta Athletic ${Date.now()}`,
        roomId: testRoom.id,
        captainId: regularUser.id,
        purse: 100.0,
      },
    });

    // 5. Seed 11 squad players and final lineup for each of the 4 teams
    const teams = [teamAlpha, teamBeta, teamGamma, teamDelta];
    const positions: PlayerPosition[] = [
      PlayerPosition.GK,
      PlayerPosition.CB,
      PlayerPosition.CB,
      PlayerPosition.LB,
      PlayerPosition.RB,
      PlayerPosition.DMF,
      PlayerPosition.CMF,
      PlayerPosition.AMF,
      PlayerPosition.LWF,
      PlayerPosition.RWF,
      PlayerPosition.CF,
    ];

    for (let tIdx = 0; tIdx < teams.length; tIdx++) {
      const currentTeam = teams[tIdx];
      const teamPlayers = catalogPlayers.slice(tIdx * 11, (tIdx + 1) * 11);

      // Add to Squad
      for (const p of teamPlayers) {
        await prisma.squad.create({
          data: {
            teamId: currentTeam.id,
            playerId: p.id,
            purchasePrice: 5.0,
          },
        });
      }

      // Create valid, submitted lineup
      const lineup = await prisma.finalLineup.create({
        data: {
          teamId: currentTeam.id,
          roomId: testRoom.id,
          formation: Formation.F_433,
          status: LineupStatus.SUBMITTED,
          isValid: true,
          averageRating: 82.0 + tIdx * 2,
          goalkeeperRating: 80.0,
          defensiveRating: 81.0,
          midfieldRating: 82.0,
          attackingRating: 83.0,
        },
      });

      // Add 11 players to lineup
      for (let pIdx = 0; pIdx < 11; pIdx++) {
        const p = teamPlayers[pIdx];
        await prisma.finalLineupPlayer.create({
          data: {
            lineupId: lineup.id,
            playerId: p.id,
            slotId: `slot-${pIdx + 1}`,
            assignedPosition: positions[pIdx],
            pitchCoordinateX: 50,
            pitchCoordinateY: (pIdx + 1) * 8,
            isGoalkeeper: positions[pIdx] === PlayerPosition.GK,
          },
        });
      }
    }
  });

  afterAll(async () => {
    // Clean up test data
    if (testRoom) {
      await prisma.room.delete({ where: { id: testRoom.id } }).catch(() => {});
    }
    if (adminUser) {
      await prisma.user.delete({ where: { id: adminUser.id } }).catch(() => {});
    }
    if (regularUser) {
      await prisma.user.delete({ where: { id: regularUser.id } }).catch(() => {});
    }
  });

  // ==========================================
  // SECTION 1: READINESS CHECK & AUTO-LOCKING
  // ==========================================
  describe('1. Tournament Readiness & Auto-Locking', () => {
    it('should detect when lineups are submitted but not yet locked', async () => {
      const readiness = await checkTournamentReadiness(testRoom.id);
      expect(readiness.isReady).toBe(false);
      expect(readiness.issues.some((i) => i.includes('not locked'))).toBe(true);
    });

    it('should allow room administrator to auto-lock all valid submitted lineups', async () => {
      const result = await autoLockTeamsLineups(adminUser.id, testRoom.id);
      expect(result.lockedCount).toBe(4);

      // Now readiness should pass
      const readiness = await checkTournamentReadiness(testRoom.id);
      expect(readiness.isReady).toBe(true);
      expect(readiness.issues.length).toBe(0);
      expect(readiness.totalTeams).toBe(4);
    });

    it('should reject non-admin from auto-locking lineups', async () => {
      await expect(
        autoLockTeamsLineups(regularUser.id, testRoom.id)
      ).rejects.toThrow('Only the room administrator');
    });

    it('should fail readiness if trading window is still OPEN', async () => {
      await prisma.tradingWindow.upsert({
        where: { roomId: testRoom.id },
        update: { status: TradingWindowStatus.OPEN },
        create: { roomId: testRoom.id, status: TradingWindowStatus.OPEN, durationMinutes: 15 },
      });

      const readiness = await checkTournamentReadiness(testRoom.id);
      expect(readiness.isReady).toBe(false);
      expect(readiness.issues.some((i) => i.includes('Trading window is still active'))).toBe(true);

      // Revert back to CLOSED
      await prisma.tradingWindow.upsert({
        where: { roomId: testRoom.id },
        update: { status: TradingWindowStatus.CLOSED },
        create: { roomId: testRoom.id, status: TradingWindowStatus.CLOSED, durationMinutes: 15 },
      });
    });
  });

  // ==========================================
  // SECTION 2: FIXTURE GENERATORS
  // ==========================================
  describe('2. Fixture Generators', () => {
    it('should generate balanced round-robin league fixtures for 4 teams', () => {
      const teams = [{ id: 'T1' }, { id: 'T2' }, { id: 'T3' }, { id: 'T4' }];
      const fixtures = generateLeagueFixtures(teams);

      // 4 teams -> 3 rounds, 2 matches per round = 6 total matches
      expect(fixtures.length).toBe(6);
      const rounds = new Set(fixtures.map((f) => f.roundNumber));
      expect(rounds.size).toBe(3);

      // Every pair of teams should play exactly once
      const pairings = new Set<string>();
      for (const f of fixtures) {
        expect(f.homeTeamId).not.toBe(f.awayTeamId);
        const pairKey = [f.homeTeamId, f.awayTeamId].sort().join('-');
        expect(pairings.has(pairKey)).toBe(false);
        pairings.add(pairKey);
      }
      expect(pairings.size).toBe(6);
    });

    it('should generate single-elimination knockout fixtures seeded by rating', () => {
      const teams = [
        { id: 'T1', averageRating: 88 },
        { id: 'T2', averageRating: 85 },
        { id: 'T3', averageRating: 81 },
        { id: 'T4', averageRating: 77 },
      ];

      const { initialMatches, totalRounds } = generateKnockoutFixtures(teams);
      expect(totalRounds).toBe(2); // SF -> Final
      expect(initialMatches.length).toBe(2);

      // 1st vs 4th, 2nd vs 3rd
      expect(initialMatches[0].homeTeamId).toBe('T1');
      expect(initialMatches[0].awayTeamId).toBe('T4');
      expect(initialMatches[1].homeTeamId).toBe('T2');
      expect(initialMatches[1].awayTeamId).toBe('T3');
    });

    it('should generate playoff semi-finals from top 4 league standings', () => {
      const standings = [{ teamId: 'T1' }, { teamId: 'T2' }, { teamId: 'T3' }, { teamId: 'T4' }];
      const playoffFixtures = generatePlayoffSemiFinals(standings, 4);

      expect(playoffFixtures.length).toBe(2);
      expect(playoffFixtures[0].stage).toBe('PLAYOFF_SEMI');
      expect(playoffFixtures[0].homeTeamId).toBe('T1');
      expect(playoffFixtures[0].awayTeamId).toBe('T4');
      expect(playoffFixtures[1].homeTeamId).toBe('T2');
      expect(playoffFixtures[1].awayTeamId).toBe('T3');
    });
  });

  // ==========================================
  // SECTION 3: MATCH ENGINE UNIT TESTS
  // ==========================================
  describe('3. Match Simulation Engine', () => {
    const makeSimTeam = (id: string, name: string, rating: number): SimTeamInput => ({
      id,
      name,
      formation: '4-3-3',
      averageRating: rating,
      goalkeeperRating: rating,
      defensiveRating: rating,
      midfieldRating: rating,
      attackingRating: rating,
      players: [
        {
          id: `${id}-gk`,
          name: `${name} Goalkeeper`,
          overallRating: rating,
          pace: 60,
          shooting: 20,
          passing: 65,
          dribbling: 40,
          defending: 50,
          physical: 75,
          goalkeeperRating: rating,
          primaryPosition: PlayerPosition.GK,
          assignedPosition: PlayerPosition.GK,
          isGoalkeeper: true,
        },
        ...Array.from({ length: 10 }, (_, i) => ({
          id: `${id}-player-${i + 1}`,
          name: `${name} Player ${i + 1}`,
          overallRating: rating,
          pace: 75,
          shooting: 75,
          passing: 75,
          dribbling: 75,
          defending: 70,
          physical: 70,
          goalkeeperRating: 10,
          primaryPosition: i < 4 ? PlayerPosition.CB : i < 7 ? PlayerPosition.CMF : PlayerPosition.CF,
          assignedPosition: i < 4 ? PlayerPosition.CB : i < 7 ? PlayerPosition.CMF : PlayerPosition.CF,
          isGoalkeeper: false,
        })),
      ],
    });

    it('should simulate a realistic football match with events, statistics and report', () => {
      const homeTeam = makeSimTeam('T_HOME', 'Real Madrid', 86);
      const awayTeam = makeSimTeam('T_AWAY', 'Barcelona', 84);

      const result = simulateFootballMatch(homeTeam, awayTeam, false, 'test-seed-1');

      expect(result.homeScore).toBeGreaterThanOrEqual(0);
      expect(result.awayScore).toBeGreaterThanOrEqual(0);
      expect(result.statistics.homePossession + result.statistics.awayPossession).toBe(100);
      expect(result.statistics.homeShots).toBeGreaterThan(0);
      expect(result.statistics.awayShots).toBeGreaterThan(0);
      expect(result.reportText).toBeDefined();
      expect(result.reportText.length).toBeGreaterThan(30);
      expect(result.mvpPlayerId).toBeDefined();

      // Goal events should match final score
      const homeGoals = result.events.filter(
        (e) => e.teamId === 'T_HOME' && (e.eventType === MatchEventType.GOAL || e.eventType === MatchEventType.PENALTY_GOAL)
      ).length;
      const awayGoals = result.events.filter(
        (e) => e.teamId === 'T_AWAY' && (e.eventType === MatchEventType.GOAL || e.eventType === MatchEventType.PENALTY_GOAL)
      ).length;

      expect(homeGoals).toBe(result.homeScore);
      expect(awayGoals).toBe(result.awayScore);
    });

    it('should be deterministic when provided with the same PRNG seed', () => {
      const homeTeam = makeSimTeam('T_HOME', 'Arsenal', 85);
      const awayTeam = makeSimTeam('T_AWAY', 'Chelsea', 82);

      const res1 = simulateFootballMatch(homeTeam, awayTeam, false, 'fixed-seed-42');
      const res2 = simulateFootballMatch(homeTeam, awayTeam, false, 'fixed-seed-42');

      expect(res1.homeScore).toBe(res2.homeScore);
      expect(res1.awayScore).toBe(res2.awayScore);
      expect(res1.statistics.homePossession).toBe(res2.statistics.homePossession);
      expect(res1.mvpPlayerId).toBe(res2.mvpPlayerId);
      expect(res1.events.length).toBe(res2.events.length);
    });

    it('should simulate a decisive penalty shootout in a tied knockout match', () => {
      const homeTeam = makeSimTeam('T_HOME', 'Bayern', 85);
      const awayTeam = makeSimTeam('T_AWAY', 'Dortmund', 85);

      // Force draw or run multiple till tie occurs in knockout mode
      let result = simulateFootballMatch(homeTeam, awayTeam, true, 'tie-seed-1');
      let attempts = 1;
      while (result.homeScore !== result.awayScore && attempts < 20) {
        attempts++;
        result = simulateFootballMatch(homeTeam, awayTeam, true, `tie-seed-${attempts}`);
      }

      if (result.homeScore === result.awayScore) {
        expect(result.homePenaltyScore).not.toBeNull();
        expect(result.awayPenaltyScore).not.toBeNull();
        expect(result.homePenaltyScore).not.toBe(result.awayPenaltyScore);
      }
    });
  });

  // ==========================================
  // SECTION 4: TOURNAMENT LIFECYCLE & ROUND SIMULATION
  // ==========================================
  describe('4. Tournament Lifecycle & Round Simulation', () => {
    let tournamentSnapshot: any;

    it('should initialize a round-robin league tournament with scheduled matches', async () => {
      tournamentSnapshot = await initializeTournament(adminUser.id, testRoom.id);

      expect(tournamentSnapshot.status).toBe(TournamentStatus.IN_PROGRESS);
      expect(tournamentSnapshot.format).toBe(TournamentFormat.LEAGUE);
      expect(tournamentSnapshot.totalRounds).toBe(3);
      expect(tournamentSnapshot.matches.length).toBe(6);
      expect(tournamentSnapshot.matches.every((m: any) => m.status === MatchStatus.SCHEDULED)).toBe(true);

      // Check room status transitioned to TOURNAMENT
      const updatedRoom = await prisma.room.findUnique({ where: { id: testRoom.id } });
      expect(updatedRoom?.status).toBe(RoomStatus.TOURNAMENT);
    });

    it('should simulate a single match and update its events and statistics', async () => {
      const firstMatch = tournamentSnapshot.matches[0];
      const simulated = await simulateMatch(firstMatch.id, adminUser.id);

      expect(simulated?.status).toBe(MatchStatus.SIMULATED);
      expect(simulated?.homeScore).toBeGreaterThanOrEqual(0);
      expect(simulated?.awayScore).toBeGreaterThanOrEqual(0);
      expect(simulated?.statistics).toBeDefined();
      expect(simulated?.events.length).toBeGreaterThanOrEqual(0);

      // The replay is saved with the result, and its final score is the saved score.
      const stored = await prisma.matchReplay.findUnique({ where: { matchId: firstMatch.id } });
      expect(stored).not.toBeNull();
      expect((stored!.data as { score: number[] }).score).toEqual([simulated!.homeScore, simulated!.awayScore]);
    });

    it('should prevent re-simulating an already simulated match (idempotency guard)', async () => {
      const firstMatch = tournamentSnapshot.matches[0];
      await expect(simulateMatch(firstMatch.id, adminUser.id)).rejects.toThrow(
        'already been simulated'
      );
    });

    it('should simulate an entire round of scheduled matches', async () => {
      const roundMatches = await simulateRound(tournamentSnapshot.id, 1, adminUser.id);
      expect(roundMatches.length).toBeGreaterThanOrEqual(1);

      // All Round 1 matches should now be SIMULATED
      const allRound1 = await prisma.match.findMany({
        where: { tournamentId: tournamentSnapshot.id, roundNumber: 1 },
      });
      expect(allRound1.every((m) => m.status === MatchStatus.SIMULATED)).toBe(true);
    });
  });

  // ==========================================
  // SECTION 5: STANDINGS & TOP PERFORMERS
  // ==========================================
  describe('5. Standings Table & Top Performers', () => {
    it('should accurately calculate standings from simulated matches', async () => {
      const tournament = await prisma.tournament.findFirst({
        where: { roomId: testRoom.id },
      });

      const standings = await calculateStandings(tournament!.id);
      expect(standings.length).toBe(4);

      // Verify points logic (Pts = 3*W + D)
      for (const row of standings) {
        expect(row.points).toBe(row.won * 3 + row.drawn);
        expect(row.goalDifference).toBe(row.goalsFor - row.goalsAgainst);
      }

      // First ranked team should have highest points or tie-breaker
      expect(standings[0].points).toBeGreaterThanOrEqual(standings[1].points);
    });

    it('should return top scorers, assists and rated players', async () => {
      const tournament = await prisma.tournament.findFirst({
        where: { roomId: testRoom.id },
      });

      const performers = await getTopPerformers(tournament!.id);
      expect(performers.topScorers).toBeDefined();
      expect(performers.topAssists).toBeDefined();
      expect(performers.topRated).toBeDefined();
    });
  });

  // ==========================================
  // SECTION 6: TOURNAMENT COMPLETION & CHAMPION
  // ==========================================
  describe('6. Tournament Completion & Champion Crowning', () => {
    it('should simulate all remaining matches and complete the tournament', async () => {
      const tournament = await prisma.tournament.findFirst({
        where: { roomId: testRoom.id },
      });

      const completedSnapshot = await simulateAllMatches(tournament!.id, adminUser.id);

      expect(completedSnapshot?.status).toBe(TournamentStatus.COMPLETED);
      expect(completedSnapshot?.championTeamId).toBeDefined();
      expect(completedSnapshot?.championTeamName).toBeDefined();

      // Check room status transitioned to COMPLETED
      const updatedRoom = await prisma.room.findUnique({ where: { id: testRoom.id } });
      expect(updatedRoom?.status).toBe(RoomStatus.COMPLETED);
    });

    it('should return a complete tournament snapshot with champion and final standings', async () => {
      const snapshot = await getTournamentSnapshot(testRoom.id);

      expect(snapshot.status).toBe(TournamentStatus.COMPLETED);
      expect(snapshot.championTeamId).not.toBeNull();
      expect(snapshot.standings.length).toBe(4);
      expect(snapshot.matches.every((m) => m.status === MatchStatus.SIMULATED)).toBe(true);
    });

    it('should execute a full KNOCKOUT tournament and advance winners to the Final', async () => {
      // Create a separate room with KNOCKOUT format
      const koRoom = await prisma.room.create({
        data: {
          name: `KO Arena ${Date.now()}`,
          code: `KOC${Math.floor(1000 + Math.random() * 9000)}`,
          adminId: adminUser.id,
          visibility: RoomVisibility.PUBLIC,
          status: RoomStatus.TRADING,
          settings: {
            create: {
              tournamentFormat: TournamentFormat.KNOCKOUT,
            },
          },
          tradingWindow: {
            create: {
              status: TradingWindowStatus.CLOSED,
            },
          },
        },
      });

      // Create 4 teams with locked lineups
      const koTeams = [];
      for (let i = 0; i < 4; i++) {
        const team = await prisma.team.create({
          data: {
            name: `KO Team ${i + 1} ${Date.now()}`,
            roomId: koRoom.id,
            captainId: adminUser.id,
            purse: 100.0,
          },
        });
        koTeams.push(team);

        const lineup = await prisma.finalLineup.create({
          data: {
            teamId: team.id,
            roomId: koRoom.id,
            status: LineupStatus.LOCKED,
            isValid: true,
            averageRating: 80.0 + i * 3,
            goalkeeperRating: 80.0,
            defensiveRating: 80.0,
            midfieldRating: 80.0,
            attackingRating: 80.0,
          },
        });

        const teamPlayers = catalogPlayers.slice(i * 11, (i + 1) * 11);
        for (let pIdx = 0; pIdx < 11; pIdx++) {
          await prisma.finalLineupPlayer.create({
            data: {
              lineupId: lineup.id,
              playerId: teamPlayers[pIdx].id,
              slotId: `ko-slot-${pIdx + 1}`,
              assignedPosition: PlayerPosition.CMF,
              pitchCoordinateX: 50,
              pitchCoordinateY: (pIdx + 1) * 8,
              isGoalkeeper: pIdx === 0,
            },
          });
        }
      }

      // Initialize knockout tournament
      const koSnapshot = await initializeTournament(adminUser.id, koRoom.id);
      expect(koSnapshot.format).toBe(TournamentFormat.KNOCKOUT);
      expect(koSnapshot.matches.length).toBe(2); // Semi-Final 1 and Semi-Final 2

      // Simulate all matches
      const completedKo = await simulateAllMatches(koSnapshot.id, adminUser.id);
      expect(completedKo?.status).toBe(TournamentStatus.COMPLETED);
      expect(completedKo?.championTeamId).toBeDefined();

      // Verify that Final match was created and simulated
      const allMatches = await prisma.match.findMany({
        where: { tournamentId: koSnapshot.id },
      });
      expect(allMatches.length).toBe(3); // 2 SFs + 1 Final
      const finalMatch = allMatches.find((m) => m.stage === 'FINAL');
      expect(finalMatch?.status).toBe(MatchStatus.SIMULATED);

      // Clean up koRoom
      await prisma.room.delete({ where: { id: koRoom.id } }).catch(() => {});
    });

    it('should execute a full LEAGUE_PLAYOFF tournament with league stage and playoffs', async () => {
      // Create a room with LEAGUE_PLAYOFF format
      const lpRoom = await prisma.room.create({
        data: {
          name: `Playoff Arena ${Date.now()}`,
          code: `LPO${Math.floor(1000 + Math.random() * 9000)}`,
          adminId: adminUser.id,
          visibility: RoomVisibility.PUBLIC,
          status: RoomStatus.TRADING,
          settings: {
            create: {
              tournamentFormat: TournamentFormat.LEAGUE_PLAYOFF,
            },
          },
          tradingWindow: {
            create: {
              status: TradingWindowStatus.CLOSED,
            },
          },
        },
      });

      // Create 4 teams with locked lineups
      for (let i = 0; i < 4; i++) {
        const team = await prisma.team.create({
          data: {
            name: `LP Team ${i + 1} ${Date.now()}`,
            roomId: lpRoom.id,
            captainId: adminUser.id,
            purse: 100.0,
          },
        });

        const lineup = await prisma.finalLineup.create({
          data: {
            teamId: team.id,
            roomId: lpRoom.id,
            status: LineupStatus.LOCKED,
            isValid: true,
            averageRating: 81.0 + i * 2,
            goalkeeperRating: 80.0,
            defensiveRating: 80.0,
            midfieldRating: 80.0,
            attackingRating: 80.0,
          },
        });

        const teamPlayers = catalogPlayers.slice(i * 11, (i + 1) * 11);
        for (let pIdx = 0; pIdx < 11; pIdx++) {
          await prisma.finalLineupPlayer.create({
            data: {
              lineupId: lineup.id,
              playerId: teamPlayers[pIdx].id,
              slotId: `lp-slot-${pIdx + 1}`,
              assignedPosition: PlayerPosition.CMF,
              pitchCoordinateX: 50,
              pitchCoordinateY: (pIdx + 1) * 8,
              isGoalkeeper: pIdx === 0,
            },
          });
        }
      }

      // Initialize
      const lpSnapshot = await initializeTournament(adminUser.id, lpRoom.id);
      expect(lpSnapshot.format).toBe(TournamentFormat.LEAGUE_PLAYOFF);
      expect(lpSnapshot.matches.length).toBe(6); // 6 league matches

      // Simulate all (league stage -> playoff semi-finals -> playoff final)
      const completedLp = await simulateAllMatches(lpSnapshot.id, adminUser.id);
      expect(completedLp?.status).toBe(TournamentStatus.COMPLETED);
      expect(completedLp?.championTeamId).toBeDefined();

      const allMatches = await prisma.match.findMany({
        where: { tournamentId: lpSnapshot.id },
      });
      // 6 league + 2 playoff SFs + 1 playoff final = 9 matches
      expect(allMatches.length).toBe(9);
      expect(allMatches.every((m) => m.status === MatchStatus.SIMULATED)).toBe(true);

      // Clean up lpRoom
      await prisma.room.delete({ where: { id: lpRoom.id } }).catch(() => {});
    });
  });
});
