import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import {
  RoomVisibility,
  RoomStatus,
  AuctionStatus,
  TradingWindowStatus,
  Formation,
  LineupStatus,
  PlayerPosition,
  TournamentFormat,
  TournamentStatus,
  MatchStatus,
} from '@prisma/client';
import { registerUser, loginUser, logoutUser, getCurrentUser } from '../src/modules/auth/service';
import {
  createRoom,
  getRoomByCode,
  joinRoomByCode,
  getPublicRooms,
} from '../src/modules/rooms/service';
import {
  createTeam,
  joinTeam,
  transferCaptaincy,
} from '../src/modules/teams/service';
import { getPlayers, getPlayerById } from '../src/modules/players/service';
import {
  generateRoomAuctionPool,
  getRoomAuctionPool,
} from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  getAuctionSnapshot,
  finalizeCurrentLot,
  advanceAuction,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { getTeamSquad } from '../src/modules/squad/squad.service';
import {
  saveLineupDraft,
  submitFinalLineup,
  lockTeamLineup,
} from '../src/modules/lineup/lineup.service';
import { generateLineupSuggestion } from '../src/modules/lineup/lineup-suggestion.service';
import { sendRoomMessage, getRoomMessages } from '../src/modules/chat/room-chat.service';
import {
  getOrCreateConversation,
  sendDirectMessage,
  getConversationMessages,
  markConversationAsRead,
} from '../src/modules/messaging/direct-message.service';
import { openTradingForTest, closeTradingForTest } from './setup/trading-helpers';
import {
  createTradeProposal,
} from '../src/modules/trading/trade-offer.service';
import { createCounterOffer } from '../src/modules/trading/trade-negotiation.service';
import { acceptTradeOffer } from '../src/modules/trading/trade-execution.service';
import {
  checkTournamentReadiness,
} from '../src/modules/tournament/readiness.service';
import {
  initializeTournament,
  getTournamentSnapshot,
} from '../src/modules/tournament/tournament-lifecycle.service';
import {
  simulateAllMatches,
} from '../src/modules/simulation/match-simulator.service';
import { calculateStandings } from '../src/modules/tournament/standings.service';

describe('Phase 9 — Complete End-to-End Workflow Integration Test', () => {
  const timestamp = Date.now();
  let userAdmin: any;
  let userCaptainB: any;
  let userCaptainC: any;
  let userMember: any;
  let unauthorizedUser: any;

  let publicRoomId: string;
  let publicRoomCode: string;
  let privateRoomId: string;
  let privateRoomCode: string;

  let teamAdmin: any;
  let teamB: any;
  let teamC: any;

  let catalogPlayers: any[] = [];

  beforeAll(async () => {
    // Fetch seeded catalog players
    catalogPlayers = await prisma.player.findMany({ take: 60 });
    if (catalogPlayers.length < 40) {
      throw new Error(`Insufficient players in database: need at least 40, found ${catalogPlayers.length}`);
    }
  });

  afterAll(async () => {
    // Cleanup created rooms and users
    if (publicRoomId) {
      await prisma.room.delete({ where: { id: publicRoomId } }).catch(() => { });
    }
    if (privateRoomId) {
      await prisma.room.delete({ where: { id: privateRoomId } }).catch(() => { });
    }
    const userIds = [
      userAdmin?.id,
      userCaptainB?.id,
      userCaptainC?.id,
      userMember?.id,
      unauthorizedUser?.id,
    ].filter(Boolean);

    for (const uid of userIds) {
      await prisma.user.delete({ where: { id: uid } }).catch(() => { });
    }
  });

  // ==========================================
  // SCENARIO 1: USER AUTHENTICATION & SESSIONS
  // ==========================================
  describe('Scenario 1: User Authentication & Sessions', () => {
    it('should register new users with hashed password and session token', async () => {
      const regAdmin = await registerUser({
        email: `e2e_admin_${timestamp}@arena.test`,
        username: `e2e_admin_${timestamp}`,
        password: 'Password123!',
      });
      userAdmin = regAdmin.user;
      expect(userAdmin.id).toBeDefined();
      expect(regAdmin.token).toBeDefined();

      const regCapB = await registerUser({
        email: `e2e_capb_${timestamp}@arena.test`,
        username: `e2e_capb_${timestamp}`,
        password: 'Password123!',
      });
      userCaptainB = regCapB.user;

      const regCapC = await registerUser({
        email: `e2e_capc_${timestamp}@arena.test`,
        username: `e2e_capc_${timestamp}`,
        password: 'Password123!',
      });
      userCaptainC = regCapC.user;

      const regMem = await registerUser({
        email: `e2e_member_${timestamp}@arena.test`,
        username: `e2e_member_${timestamp}`,
        password: 'Password123!',
      });
      userMember = regMem.user;

      const regUnauth = await registerUser({
        email: `e2e_unauth_${timestamp}@arena.test`,
        username: `e2e_unauth_${timestamp}`,
        password: 'Password123!',
      });
      unauthorizedUser = regUnauth.user;
    });

    it('should authenticate user and retrieve session via token', async () => {
      const loginRes = await loginUser({
        identifier: `e2e_admin_${timestamp}@arena.test`,
        password: 'Password123!',
      });

      expect(loginRes.user.email).toBe(`e2e_admin_${timestamp}@arena.test`);
      const authUser = await getCurrentUser(loginRes.token);
      expect(authUser?.id).toBe(userAdmin.id);
    });

    it('should reject invalid password or non-existent user', async () => {
      await expect(
        loginUser({
          identifier: `e2e_admin_${timestamp}@arena.test`,
          password: 'WrongPassword!',
        })
      ).rejects.toThrow();

      await expect(
        loginUser({
          identifier: 'non_existent_user@arena.test',
          password: 'Password123!',
        })
      ).rejects.toThrow();
    });

    it('should log out user and invalidate session token', async () => {
      const loginRes = await loginUser({
        identifier: `e2e_member_${timestamp}@arena.test`,
        password: 'Password123!',
      });

      expect(loginRes.token).toBeDefined();
      const validBefore = await getCurrentUser(loginRes.token);
      expect(validBefore).not.toBeNull();

      await logoutUser(loginRes.token);
      const invalidAfter = await getCurrentUser(loginRes.token);
      expect(invalidAfter).toBeNull();
    });
  });

  // ==========================================
  // SCENARIO 2: ROOM CREATION & PERMISSIONS
  // ==========================================
  describe('Scenario 2: Room Creation & Permissions', () => {
    it('should create public and private rooms with configuration settings', async () => {
      const pubRoom = await createRoom(userAdmin.id, {
        name: `E2E Premier League ${timestamp}`,
        description: 'End-to-End Demonstration Room',
        visibility: RoomVisibility.PUBLIC,
        maxTeams: 4,
        maxMembersPerTeam: 2,
        initialPurse: 100.0,
        squadSize: 15,
        minPlayers: 11,
        maxPlayers: 18,
        playersPerRound: 7,
        tournamentFormat: TournamentFormat.LEAGUE_PLAYOFF,
      });

      publicRoomId = pubRoom.id;
      publicRoomCode = pubRoom.code;
      expect(publicRoomId).toBeDefined();
      expect(publicRoomCode).toHaveLength(6);

      const privRoom = await createRoom(userAdmin.id, {
        name: `E2E Private Arena ${timestamp}`,
        visibility: RoomVisibility.PRIVATE,
        maxTeams: 4,
        initialPurse: 100.0,
      });

      privateRoomId = privRoom.id;
      privateRoomCode = privRoom.code;
      expect(privateRoomId).toBeDefined();
    });

    it('should retrieve room by invitation code and verify visibility directory isolation', async () => {
      const fetched = await getRoomByCode(publicRoomCode, userAdmin.id);
      expect(fetched.id).toBe(publicRoomId);
      expect(fetched.name).toBe(`E2E Premier League ${timestamp}`);

      const publicRooms = await getPublicRooms();
      expect(publicRooms.some((r) => r.code === publicRoomCode)).toBe(true);
      expect(publicRooms.some((r) => r.code === privateRoomCode)).toBe(false); // Private excluded
    });
  });

  // ==========================================
  // SCENARIO 3: TEAM FORMATION & COLLABORATION
  // ==========================================
  describe('Scenario 3: Team Formation & Collaboration', () => {
    it('should join members to room and allow participants to found franchises', async () => {
      // Join users B, C, Member to the room
      await joinRoomByCode(userCaptainB.id, publicRoomCode);
      await joinRoomByCode(userCaptainC.id, publicRoomCode);
      await joinRoomByCode(userMember.id, publicRoomCode);

      // Admin founds Team Alpha
      teamAdmin = await createTeam(userAdmin.id, publicRoomId, {
        name: `Apex FC ${timestamp}`,
      });
      expect(teamAdmin.captainId).toBe(userAdmin.id);

      // User B founds Team Beta
      teamB = await createTeam(userCaptainB.id, publicRoomId, {
        name: `Blaze United ${timestamp}`,
      });
      expect(teamB.captainId).toBe(userCaptainB.id);

      // User C founds Team Gamma
      teamC = await createTeam(userCaptainC.id, publicRoomId, {
        name: `Cosmos Athletic ${timestamp}`,
      });
      expect(teamC.captainId).toBe(userCaptainC.id);
    });

    it('should allow collaborative team members to join up to maxMembersPerTeam', async () => {
      const memberRes = await joinTeam(userMember.id, teamAdmin.id);
      expect(memberRes.userId).toBe(userMember.id);
      expect(memberRes.teamId).toBe(teamAdmin.id);
    });

    it('should support captaincy transfer within a collaborative franchise', async () => {
      await transferCaptaincy(userAdmin.id, teamAdmin.id, userMember.id);

      let updatedTeam = await prisma.team.findUnique({ where: { id: teamAdmin.id } });
      expect(updatedTeam?.captainId).toBe(userMember.id);

      // Transfer back to admin for rest of test
      await transferCaptaincy(userMember.id, teamAdmin.id, userAdmin.id);
      updatedTeam = await prisma.team.findUnique({ where: { id: teamAdmin.id } });
      expect(updatedTeam?.captainId).toBe(userAdmin.id);
    });
  });

  // ==========================================
  // SCENARIO 4: PLAYER DATABASE & POOL GENERATION
  // ==========================================
  describe('Scenario 4: Player Database & Pool Generation', () => {
    it('should browse player catalog and retrieve player details', async () => {
      const playersRes = await getPlayers({ limit: 10 });
      expect(playersRes.players.length).toBe(10);
      expect(playersRes.total).toBeGreaterThanOrEqual(40);

      const samplePlayer = await getPlayerById(playersRes.players[0].id);
      expect(samplePlayer).toBeDefined();
      expect(samplePlayer?.basePrice).toBeGreaterThan(0);
      // No rating of any kind reaches users.
      expect((samplePlayer as any)?.overallRating).toBeUndefined();
      expect((samplePlayer as any)?.keyStats).toBeUndefined();
      expect((samplePlayer as any)?.finishing).toBeUndefined();
      expect(samplePlayer?.primaryPosition).toBeDefined();
    });

    it('should generate room-specific auction pool with zero internal duplicates', async () => {
      const pool = await generateRoomAuctionPool(publicRoomId, {
        totalRounds: 4,
        playersPerRound: 7,
        seed: 'E2E_SEED_1',
      });
      expect(pool.totalPlayers).toBe(28);

      const playerIds = pool.rounds.flatMap((r) => r.players.map((p) => p.id));
      const uniqueIds = new Set(playerIds);
      expect(uniqueIds.size).toBe(playerIds.length);
    });
  });

  // ==========================================
  // SCENARIO 5: LIVE AUCTION ENGINE & BIDDING
  // ==========================================
  describe('Scenario 5: Live Auction Engine & Bidding', () => {
    it('should initialize auction state and start lot bidding', async () => {
      // Transition room status to AUCTION_READY then initialize
      await prisma.room.update({
        where: { id: publicRoomId },
        data: { status: RoomStatus.AUCTION_READY },
      });

      await initializeAuctionForRoom(publicRoomId, userAdmin.id);
      const startRes = await startAuction(publicRoomId, userAdmin.id);
      expect(startRes).toBeDefined();

      const snapshot = await getAuctionSnapshot(publicRoomId);
      expect(snapshot!.currentLot).toBeDefined();
    });

    it('should process concurrent bids, enforce increments, and deduct purse upon lot finalization', async () => {
      const snapshot = await getAuctionSnapshot(publicRoomId);
      const lotId = snapshot!.currentLot!.lotId;
      const basePrice = snapshot!.currentLot!.basePrice;
      const bid1Amount = Math.max(5.0, basePrice);
      const bid2Amount = bid1Amount + 2.0;

      // Bid 1: Team Alpha bids opening amount at or above base price
      const bid1 = await placeBid({
        roomId: publicRoomId,
        lotId,
        teamId: teamAdmin.id,
        userId: userAdmin.id,
        amount: bid1Amount,
      });
      expect(bid1.success).toBe(true);

      // Bid 2: Team Beta outbids
      const bid2 = await placeBid({
        roomId: publicRoomId,
        lotId,
        teamId: teamB.id,
        userId: userCaptainB.id,
        amount: bid2Amount,
      });
      expect(bid2.success).toBe(true);

      // Finalize current lot
      const finalized = await finalizeCurrentLot(publicRoomId);
      expect(finalized!.isSold).toBe(true);
      expect(finalized!.winningTeamId).toBe(teamB.id);

      // Team Beta should now have the player in their Squad and purse deducted
      const squadB = await getTeamSquad(teamB.id);
      expect(squadB.stats.totalPlayers).toBe(1);
      expect(squadB.stats.remainingPurse).toBeCloseTo(100.0 - bid2Amount, 1);
    });
  });

  // ==========================================
  // SCENARIO 6: SQUAD MANAGEMENT & PLAYING XI
  // ==========================================
  describe('Scenario 6: Squad Management & Playing XI', () => {
    beforeAll(async () => {
      // Seed all 3 teams with 11 players covering every position needed by 4-3-3
      const usedIds = new Set<string>();
      const teams = [teamAdmin, teamB, teamC];
      const formationPositions = [
        PlayerPosition.GK,
        PlayerPosition.LB,
        PlayerPosition.CB,
        PlayerPosition.CB,
        PlayerPosition.RB,
        PlayerPosition.DMF,
        PlayerPosition.CMF,
        PlayerPosition.CMF,
        PlayerPosition.LWF,
        PlayerPosition.CF,
        PlayerPosition.RWF,
      ];

      for (const currentTeam of teams) {
        for (const pos of formationPositions) {
          const candidate = await prisma.player.findFirst({
            where: {
              primaryPosition: pos,
              id: { notIn: Array.from(usedIds) },
            },
          });
          if (candidate) {
            usedIds.add(candidate.id);
            await prisma.squad.upsert({
              where: {
                teamId_playerId: { teamId: currentTeam.id, playerId: candidate.id },
              },
              create: {
                teamId: currentTeam.id,
                playerId: candidate.id,
                purchasePrice: 4.0,
              },
              update: {},
            });
          }
        }
      }
    });

    it('should assign players to a formation and auto-suggest optimal starting XI', async () => {
      const suggested = await generateLineupSuggestion(teamAdmin.id, Formation.F_433);
      expect(suggested.assignments.length).toBe(11);

      // Save draft lineup
      const draft = await saveLineupDraft({
        userId: userAdmin.id,
        teamId: teamAdmin.id,
        formation: Formation.F_433,
        assignments: suggested.assignments,
      });

      expect(draft.status).toBe(LineupStatus.DRAFT);
      expect(draft.isValid).toBe(true);
    });

    it('should submit and lock starting lineup', async () => {
      const suggested = await generateLineupSuggestion(teamAdmin.id, Formation.F_433);

      const submitted = await submitFinalLineup({
        userId: userAdmin.id,
        teamId: teamAdmin.id,
        formation: Formation.F_433,
        assignments: suggested.assignments,
      });
      expect(submitted.status).toBe(LineupStatus.SUBMITTED);

      const locked = await lockTeamLineup(userAdmin.id, teamAdmin.id);
      expect(locked.status).toBe(LineupStatus.LOCKED);

      // Also submit and lock lineups for Team B and Team C so all room teams are ready
      for (const t of [teamB, teamC]) {
        const tSug = await generateLineupSuggestion(t.id, Formation.F_433);
        const tCapId = t.id === teamB.id ? userCaptainB.id : userCaptainC.id;
        await submitFinalLineup({
          userId: tCapId,
          teamId: t.id,
          formation: Formation.F_433,
          assignments: tSug.assignments,
        });
        await lockTeamLineup(userAdmin.id, t.id);
      }
    });
  });

  // ==========================================
  // SCENARIO 7: CHAT AND PRIVATE MESSAGING
  // ==========================================
  describe('Scenario 7: Chat and Private Messaging', () => {
    it('should deliver and persist room broadcast messages', async () => {
      const msg = await sendRoomMessage(
        userAdmin.id,
        publicRoomId,
        'Welcome to the tournament arena!'
      );

      expect(msg.content).toBe('Welcome to the tournament arena!');

      const history = await getRoomMessages(userAdmin.id, publicRoomId);
      expect(history.messages.some((m) => m.content.includes('Welcome to the tournament arena!'))).toBe(true);
    });

    it('should isolate room messages from non-members', async () => {
      await expect(
        getRoomMessages(unauthorizedUser.id, publicRoomId)
      ).rejects.toThrow();
    });

    it('should deliver 1-on-1 direct messages with read receipts', async () => {
      const conversation = await getOrCreateConversation(userAdmin.id, userCaptainB.id);

      const dmRes = await sendDirectMessage(
        userAdmin.id,
        conversation.id,
        'Are you open to trading a winger?'
      );

      expect(dmRes.message.content).toBe('Are you open to trading a winger?');

      const thread = await getConversationMessages(userCaptainB.id, conversation.id);
      expect(thread.messages.length).toBeGreaterThan(0);

      const readRes = await markConversationAsRead(userCaptainB.id, conversation.id);
      expect(readRes.count).toBeGreaterThanOrEqual(1);
    });
  });

  // ==========================================
  // SCENARIO 8: TRADING WINDOW & ATOMIC TRANSFER
  // ==========================================
  describe('Scenario 8: Trading Window & Atomic Transfer', () => {
    let offerId: string;
    let playerFromA: string;
    let playerFromB: string;
    let extraFromA: string;
    let extraFromB: string;

    beforeAll(async () => {
      // Transition room to TRADING and complete auction
      await prisma.room.update({
        where: { id: publicRoomId },
        data: { status: RoomStatus.TRADING },
      });
      await prisma.auction.update({
        where: { roomId: publicRoomId },
        data: { status: AuctionStatus.AUCTION_COMPLETED },
      });

      // Trading opens (as the server opens it when the auction ends)
      await openTradingForTest(publicRoomId);

      // Unlock Team Admin and Team B lineups to allow trading squad players
      await prisma.finalLineup.update({
        where: { teamId: teamAdmin.id },
        data: { status: LineupStatus.DRAFT },
      });
      await prisma.finalLineup.update({
        where: { teamId: teamB.id },
        data: { status: LineupStatus.DRAFT },
      });

      // Get one player from Team Admin and one from Team Beta
      const squadA = await prisma.squad.findMany({ where: { teamId: teamAdmin.id }, include: { player: true } });
      const squadB = await prisma.squad.findMany({ where: { teamId: teamB.id }, include: { player: true } });

      playerFromA = squadA[0].playerId;
      playerFromB = squadB[0].playerId;
      // One more outfield player each, for a bigger first version of the offer.
      const outfield = (s: (typeof squadA)[number]) => s.player.primaryPosition !== 'GK' && s.player.secondaryPosition !== 'GK';
      extraFromA = squadA.find((s) => s.playerId !== playerFromA && outfield(s))!.playerId;
      extraFromB = squadB.find((s) => s.playerId !== playerFromB && outfield(s))!.playerId;
    });

    it('should create multi-player trade proposal and support counteroffers', async () => {
      const proposal = await createTradeProposal(
        userAdmin.id,
        publicRoomId,
        teamAdmin.id,
        {
          receiverTeamId: teamB.id,
          offeredPlayerIds: [playerFromA, extraFromA],
          requestedPlayerIds: [playerFromB, extraFromB],
          message: 'Two-for-two swap.',
        }
      );

      offerId = proposal.id;
      expect(proposal.status).toBe('PENDING');

      // Team Beta counters with changed terms (a counter must change them)
      const counter = await createCounterOffer(userCaptainB.id, offerId, {
        offeredPlayerIds: [playerFromB],
        requestedPlayerIds: [playerFromA],
        message: 'Just the first pair.',
      });

      expect(counter.currentVersionNumber).toBe(2);
      expect(counter.receiverAccepted).toBe(true);
      expect(counter.senderAccepted).toBe(false);
    });

    it('should atomically transfer player ownership on mutual acceptance without altering purses', async () => {
      const preTeamA = await prisma.team.findUnique({ where: { id: teamAdmin.id } });
      const preTeamB = await prisma.team.findUnique({ where: { id: teamB.id } });

      // Team Admin accepts the counteroffer version
      const exec = await acceptTradeOffer(userAdmin.id, offerId, 2);
      expect(exec.executed).toBe(true);
      expect(exec.offer.status).toBe('EXECUTED');

      // Verify Player Transfer in Squad table
      const squadAAfter = await prisma.squad.findMany({ where: { teamId: teamAdmin.id } });
      const squadBAfter = await prisma.squad.findMany({ where: { teamId: teamB.id } });

      expect(squadAAfter.some((s) => s.playerId === playerFromB)).toBe(true);
      expect(squadBAfter.some((s) => s.playerId === playerFromA)).toBe(true);

      // Verify Purses Unchanged
      const postTeamA = await prisma.team.findUnique({ where: { id: teamAdmin.id } });
      const postTeamB = await prisma.team.findUnique({ where: { id: teamB.id } });

      expect(postTeamA?.purse).toBe(preTeamA?.purse);
      expect(postTeamB?.purse).toBe(preTeamB?.purse);

      // Trading's timer runs out before the tournament
      await closeTradingForTest(publicRoomId);
    });
  });

  // ==========================================
  // SCENARIO 9: TOURNAMENT & CHAMPION CROWNING
  // ==========================================
  describe('Scenario 9: Tournament & Champion Crowning', () => {
    beforeAll(async () => {
      // Ensure trading window is closed
      try {
        await closeTradingForTest(publicRoomId);
      } catch {
        // Already closed or not open
      }

      // Re-populate valid 11-player lineups for all 3 teams and lock them
      const teams = [teamAdmin, teamB, teamC];
      for (const t of teams) {
        const squad = await prisma.squad.findMany({ where: { teamId: t.id }, take: 11 });

        // Clean out existing lineup players and recreate 11 valid starting players
        const lineup = await prisma.finalLineup.upsert({
          where: { teamId: t.id },
          create: {
            teamId: t.id,
            roomId: publicRoomId,
            status: LineupStatus.LOCKED,
            isValid: true,
            averageRating: 82.0,
            goalkeeperRating: 80.0,
            defensiveRating: 80.0,
            midfieldRating: 80.0,
            attackingRating: 80.0,
          },
          update: {
            status: LineupStatus.LOCKED,
            isValid: true,
            averageRating: 82.0,
          },
        });

        await prisma.finalLineupPlayer.deleteMany({ where: { lineupId: lineup.id } });

        for (let idx = 0; idx < 11; idx++) {
          await prisma.finalLineupPlayer.create({
            data: {
              lineupId: lineup.id,
              playerId: squad[idx].playerId,
              slotId: `slot-${idx + 1}`,
              assignedPosition: PlayerPosition.CMF,
              pitchCoordinateX: 50,
              pitchCoordinateY: (idx + 1) * 8,
              isGoalkeeper: idx === 0,
            },
          });
        }
      }
    });

    it('should verify tournament readiness and initialize tournament with fixtures', async () => {
      const readiness = await checkTournamentReadiness(publicRoomId);
      if (!readiness.isReady) {
        console.error('Readiness issues:', readiness.issues);
      }
      expect(readiness.isReady).toBe(true);

      const snapshot = await initializeTournament(userAdmin.id, publicRoomId);
      expect(snapshot.status).toBe(TournamentStatus.IN_PROGRESS);
      expect(snapshot.matches.length).toBeGreaterThan(0);
    });

    it('should simulate all tournament matches, calculate standings, and crown champion', async () => {
      const initialSnapshot = await getTournamentSnapshot(publicRoomId);
      expect(initialSnapshot.matches.some((m) => m.status === MatchStatus.SCHEDULED)).toBe(true);

      const completed = await simulateAllMatches(initialSnapshot.id, userAdmin.id);
      expect(completed?.status).toBe(TournamentStatus.COMPLETED);
      expect(completed?.championTeamId).toBeDefined();
      expect(completed?.championTeamName).toBeDefined();

      const finalStandings = await calculateStandings(initialSnapshot.id);
      expect(finalStandings.length).toBeGreaterThanOrEqual(2);
      expect(finalStandings[0].points).toBeGreaterThanOrEqual(finalStandings[1].points);
    });
  });
});
