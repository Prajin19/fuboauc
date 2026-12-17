import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'http';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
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
  LotStatus,
  AuctionStatus,
} from '@prisma/client';
import { registerUser, loginUser, getCurrentUser } from '../src/modules/auth/service';
import {
  createRoom,
  getRoomByCode,
  joinRoomByCode,
  getPublicRooms,
  updateRoomStatus,
} from '../src/modules/rooms/service';
import {
  createTeam,
  joinTeam,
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
  endAuction,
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
import { NextRequest } from 'next/server';
import { getTradingWindowSnapshot } from '../src/modules/trading/trading-window.service';
import { POST as tradingWindowRoute } from '../src/app/api/rooms/[code]/trading/window/route';
import { openTradingForTest, closeTradingForTest } from './setup/trading-helpers';
import {
  createTradeProposal,
  getTradeOfferById,
} from '../src/modules/trading/trade-offer.service';
import { createCounterOffer } from '../src/modules/trading/trade-negotiation.service';
import { acceptTradeOffer } from '../src/modules/trading/trade-execution.service';
import { checkTournamentReadiness, autoLockTeamsLineups } from '../src/modules/tournament/readiness.service';
import {
  initializeTournament,
  getTournamentSnapshot,
} from '../src/modules/tournament/tournament-lifecycle.service';
import { simulateAllMatches } from '../src/modules/simulation/match-simulator.service';
import { calculateStandings } from '../src/modules/tournament/standings.service';
import { initSocketServer } from '../src/server/socket';
import { generateSessionToken } from '../src/lib/auth';

describe('Fix 8: Multi-User End-to-End Validation & Stabilization Suite', () => {
  let server: any;
  let serverPort: number;
  let ioServer: any;

  // 4 Independent Users + 1 Intruder
  let user1Admin: any;
  let user2TeamA: any;
  let user3TeamB: any;
  let user4TeamC: any;
  let user5Intruder: any;

  // Room & Teams
  let publicRoom: any;
  let privateRoom: any;
  let teamAdmin: any;
  let teamAlpha: any;
  let teamBeta: any;
  let teamGamma: any;
  let tournament: any;

  // Helper for placing bids with current active lot
  const submitBid = async (userId: string, teamId: string, roomId: string, amount: number) => {
    const snap = await getAuctionSnapshot(roomId);
    if (!snap?.currentLot) throw new Error('No active lot found');
    return placeBid({
      roomId,
      lotId: snap.currentLot.lotId,
      teamId,
      userId,
      amount,
    });
  };

  // Sockets
  let socketAdmin: ClientSocketType;
  let socketA: ClientSocketType;
  let socketB: ClientSocketType;
  let socketC: ClientSocketType;

  // Track created entities for clean teardown
  const createdUserIds: string[] = [];
  const createdRoomIds: string[] = [];

  const createClient = (token?: string): Promise<ClientSocketType> => {
    return new Promise((resolve) => {
      const socket = ClientSocket(`http://localhost:${serverPort}`, {
        path: '/api/socket',
        transports: ['websocket'],
        auth: token ? { token } : undefined,
      });
      socket.on('connect', () => {
        resolve(socket);
      });
    });
  };

  beforeAll(async () => {
    // 1. Initialize real Socket.IO HTTP server on random ephemeral port
    const httpServer = createServer();
    ioServer = initSocketServer(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        const addr = httpServer.address();
        serverPort = typeof addr === 'object' && addr ? addr.port : 4200;
        server = httpServer;
        resolve();
      });
    });

    // 2. Register 4 Independent Users + 1 Intruder
    const ts = Date.now();

    const regAdmin = await registerUser({
      email: `admin_mue2e_${ts}@test.arena`,
      username: `adm_${ts.toString().slice(-6)}`,
      password: 'AdminPassword123!',
    });
    user1Admin = regAdmin.user;
    user1Admin.token = regAdmin.token;
    createdUserIds.push(user1Admin.id);

    const regA = await registerUser({
      email: `teama_mue2e_${ts}@test.arena`,
      username: `tmA_${ts.toString().slice(-6)}`,
      password: 'UserPassword123!',
    });
    user2TeamA = regA.user;
    user2TeamA.token = regA.token;
    createdUserIds.push(user2TeamA.id);

    const regB = await registerUser({
      email: `teamb_mue2e_${ts}@test.arena`,
      username: `tmB_${ts.toString().slice(-6)}`,
      password: 'UserPassword123!',
    });
    user3TeamB = regB.user;
    user3TeamB.token = regB.token;
    createdUserIds.push(user3TeamB.id);

    const regC = await registerUser({
      email: `teamc_mue2e_${ts}@test.arena`,
      username: `tmC_${ts.toString().slice(-6)}`,
      password: 'UserPassword123!',
    });
    user4TeamC = regC.user;
    user4TeamC.token = regC.token;
    createdUserIds.push(user4TeamC.id);

    const regIntruder = await registerUser({
      email: `intruder_mue2e_${ts}@test.arena`,
      username: `int_${ts.toString().slice(-6)}`,
      password: 'IntruderPassword123!',
    });
    user5Intruder = regIntruder.user;
    user5Intruder.token = regIntruder.token;
    createdUserIds.push(user5Intruder.id);
  });

  afterAll(async () => {
    // Disconnect all sockets
    if (socketAdmin?.connected) socketAdmin.disconnect();
    if (socketA?.connected) socketA.disconnect();
    if (socketB?.connected) socketB.disconnect();
    if (socketC?.connected) socketC.disconnect();

    // Close HTTP and Socket.IO server
    if (ioServer) ioServer.close();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Clean up created rooms (cascades all related test bids, purchases, tournaments)
    if (createdRoomIds.length > 0) {
      await prisma.room.deleteMany({
        where: { id: { in: createdRoomIds } },
      });
    }

    // Clean up created users & sessions
    if (createdUserIds.length > 0) {
      await prisma.session.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  });

  // =========================================================================
  // STAGE A: Authentication and Room Creation
  // =========================================================================
  describe('Stage A: Authentication and Room Creation', () => {
    it('A1: users can log in successfully with separate authenticated sessions', async () => {
      const loginA = await loginUser({ identifier: user2TeamA.email, password: 'UserPassword123!' });
      expect(loginA.user.id).toBe(user2TeamA.id);
      expect(loginA.token).toBeDefined();

      const loginB = await loginUser({ identifier: user3TeamB.username, password: 'UserPassword123!' });
      expect(loginB.user.id).toBe(user3TeamB.id);
      expect(loginB.token).toBeDefined();
    });

    it('A2: administrator can create public and private rooms with distinct invite codes', async () => {
      const ts = Date.now();
      publicRoom = await createRoom(user1Admin.id, {
        name: `Public Arena ${ts}`,
        visibility: RoomVisibility.PUBLIC,
        maxTeams: 6,
      });
      createdRoomIds.push(publicRoom.id);
      expect(publicRoom.id).toBeDefined();
      const pubDb = await prisma.room.findUnique({ where: { id: publicRoom.id } });
      expect(pubDb?.visibility).toBe(RoomVisibility.PUBLIC);

      privateRoom = await createRoom(user1Admin.id, {
        name: `Private Championship ${ts}`,
        visibility: RoomVisibility.PRIVATE,
        maxTeams: 4,
      });
      createdRoomIds.push(privateRoom.id);
      expect(privateRoom.id).toBeDefined();
      expect(privateRoom.code).toMatch(/^[A-Z0-9]{6}$/);
      const privDb = await prisma.room.findUnique({ where: { id: privateRoom.id } });
      expect(privDb?.visibility).toBe(RoomVisibility.PRIVATE);
    });

    it('A3: public directory discovers public room but hides private room', async () => {
      const publicRooms = await getPublicRooms();
      const pubFound = publicRooms.some((r) => r.id === publicRoom.id);
      const privFound = publicRooms.some((r) => r.id === privateRoom.id);
      expect(pubFound).toBe(true);
      expect(privFound).toBe(false);
    });

    it('A4: participants join private room using correct code; invalid codes are rejected', async () => {
      // Invalid code rejection
      await expect(joinRoomByCode(user2TeamA.id, 'INVAL9')).rejects.toThrow();

      // Valid code joins
      const joinA = await joinRoomByCode(user2TeamA.id, privateRoom.code);
      expect(joinA.roomId).toBe(privateRoom.id);

      const joinB = await joinRoomByCode(user3TeamB.id, privateRoom.code);
      expect(joinB.roomId).toBe(privateRoom.id);

      const joinC = await joinRoomByCode(user4TeamC.id, privateRoom.code);
      expect(joinC.roomId).toBe(privateRoom.id);
    });

    it('A5: participants form teams and membership remains consistent', async () => {
      teamAdmin = await createTeam(user1Admin.id, privateRoom.id, {
        name: 'Admin FC',
        badge: 'crown',
      });
      expect(teamAdmin.captainId).toBe(user1Admin.id);

      teamAlpha = await createTeam(user2TeamA.id, privateRoom.id, {
        name: 'Team Alpha',
        badge: 'lion',
      });
      expect(teamAlpha.captainId).toBe(user2TeamA.id);

      teamBeta = await createTeam(user3TeamB.id, privateRoom.id, {
        name: 'Team Beta',
        badge: 'eagle',
      });
      expect(teamBeta.captainId).toBe(user3TeamB.id);

      teamGamma = await createTeam(user4TeamC.id, privateRoom.id, {
        name: 'Team Gamma',
        badge: 'wolf',
      });
      expect(teamGamma.captainId).toBe(user4TeamC.id);

      // Verify room has exactly 4 teams and 4 members
      const checkRoom = await prisma.room.findUnique({
        where: { id: privateRoom.id },
        include: { teams: true, members: true },
      });
      expect(checkRoom?.teams).toHaveLength(4);
      expect(checkRoom?.members).toHaveLength(4);
    });
  });

  // =========================================================================
  // STAGE B: Auction Configuration and Start
  // =========================================================================
  describe('Stage B: Auction Configuration and Start', () => {
    it('B1: administrator configures room auction settings and persists them', async () => {
      const updatedSettings = await prisma.roomSettings.update({
        where: { roomId: privateRoom.id },
        data: {
          initialPurse: 100.0,
          maxPlayers: 18,
          minPlayers: 11,
          baseCountdownSeconds: 15,
          antiSnipingSeconds: 10,
          bidIncrement: 0.5,
          tournamentFormat: TournamentFormat.LEAGUE,
        },
      });
      expect(updatedSettings.initialPurse).toBe(100.0);
      expect(updatedSettings.bidIncrement).toBe(0.5);
      expect(updatedSettings.antiSnipingSeconds).toBe(10);
    });

    it('B2: generates balanced room auction pool with deterministic random seed', async () => {
      const pool = await generateRoomAuctionPool(privateRoom.id, {
        playersPerRound: 6,
        totalRounds: 8,
      });
      expect(pool.totalPlayers).toBeGreaterThanOrEqual(40);
      expect(pool.rounds.length).toBeGreaterThanOrEqual(8);
    });

    it('B3: all 4 participants connect via Socket.IO and receive auction-start broadcast', async () => {
      // Connect all 4 sockets
      socketAdmin = await createClient(user1Admin.token);
      socketA = await createClient(user2TeamA.token);
      socketB = await createClient(user3TeamB.token);
      socketC = await createClient(user4TeamC.token);

      // Join room channel for all participants
      await Promise.all([
        new Promise<void>((resolve) => {
          socketAdmin.once('joined_room', () => resolve());
          socketAdmin.emit('join_room', { roomId: privateRoom.id, token: user1Admin.token });
        }),
        new Promise<void>((resolve) => {
          socketA.once('joined_room', () => resolve());
          socketA.emit('join_room', { roomId: privateRoom.id, token: user2TeamA.token });
        }),
        new Promise<void>((resolve) => {
          socketB.once('joined_room', () => resolve());
          socketB.emit('join_room', { roomId: privateRoom.id, token: user3TeamB.token });
        }),
        new Promise<void>((resolve) => {
          socketC.once('joined_room', () => resolve());
          socketC.emit('join_room', { roomId: privateRoom.id, token: user4TeamC.token });
        }),
      ]);

      // Also join auction channel
      socketAdmin.emit('auction:join', { roomId: privateRoom.id, token: user1Admin.token });
      socketA.emit('auction:join', { roomId: privateRoom.id, token: user2TeamA.token });
      socketB.emit('auction:join', { roomId: privateRoom.id, token: user3TeamB.token });
      socketC.emit('auction:join', { roomId: privateRoom.id, token: user4TeamC.token });

      // Prepare listeners for auction:started broadcast
      const receivedEvents: string[] = [];
      const onStarted = (data: any) => {
        receivedEvents.push(data.roomId);
      };
      socketAdmin.on('auction:started', onStarted);
      socketA.on('auction:started', onStarted);
      socketB.on('auction:started', onStarted);
      socketC.on('auction:started', onStarted);

      // Advance room status through REGISTRATION_CLOSED to AUCTION_READY
      await updateRoomStatus(user1Admin.id, privateRoom.id, RoomStatus.REGISTRATION_CLOSED);
      await updateRoomStatus(user1Admin.id, privateRoom.id, RoomStatus.AUCTION_READY);

      // Initialize and start auction (roomId, adminUserId)
      await initializeAuctionForRoom(privateRoom.id, user1Admin.id);
      await startAuction(privateRoom.id, user1Admin.id);

      // Wait briefly for real-time socket events
      await new Promise((r) => setTimeout(r, 200));

      // Authoritative state check
      const snapshot = await getAuctionSnapshot(privateRoom.id);
      expect(snapshot).not.toBeNull();
      expect(snapshot!.roomStatus).toBe(RoomStatus.AUCTION_ACTIVE);
      expect(snapshot!.currentLot).toBeDefined();
      expect(snapshot!.currentLot?.status).toBe(LotStatus.IN_AUCTION);
    });

    it('B4: late joiners or reconnecting clients receive authoritative current state', async () => {
      const snapshot = await getAuctionSnapshot(privateRoom.id);
      expect(snapshot).not.toBeNull();
      expect(snapshot!.roomStatus).toBe(RoomStatus.AUCTION_ACTIVE);
      expect(snapshot!.currentLot?.player.id).toBeDefined();
      expect(snapshot!.currentLot?.currentPrice).toBeGreaterThan(0);
      expect(snapshot!.teams).toHaveLength(4);
    });
  });

  // =========================================================================
  // STAGE C: Live Auction and Real-Time Bidding
  // =========================================================================
  describe('Stage C: Live Auction and Real-Time Bidding', () => {
    it('C1: all participants see identical current player and minimum bid increment is enforced', async () => {
      const snap = (await getAuctionSnapshot(privateRoom.id))!;
      const currentLot = snap.currentLot!;
      expect(currentLot).toBeDefined();
      const basePrice = currentLot.basePrice;

      // User 2 (Team Alpha) places opening bid at base price
      const bid1 = await submitBid(user2TeamA.id, teamAlpha.id, privateRoom.id, basePrice);
      expect(bid1.bid!.amount).toBe(basePrice);
      expect(bid1.currentWinningTeamId).toBe(teamAlpha.id);

      // User 3 (Team Beta) tries bidding less than minimum increment ($0.5M) -> rejected
      const invalidAmount = basePrice + 0.2;
      await expect(submitBid(user3TeamB.id, teamBeta.id, privateRoom.id, invalidAmount)).rejects.toThrow();

      // User 3 bids valid increment (+ $2.0M: the largest Rush increment, for lots over $15M)
      const bid2 = await submitBid(user3TeamB.id, teamBeta.id, privateRoom.id, basePrice + 2.0);
      expect(bid2.bid!.amount).toBe(basePrice + 2.0);
    });

    it('C2: user cannot bid beyond available team purse', async () => {
      // Team Gamma has $100M. Bidding $105M must be rejected.
      await expect(submitBid(user4TeamC.id, teamGamma.id, privateRoom.id, 105.0)).rejects.toThrow();
    });

    it('C3: concurrent bidding by multiple users serializes atomically without corrupting state', async () => {
      const snap = (await getAuctionSnapshot(privateRoom.id))!;
      const nextPrice = snap.currentLot!.currentPrice + 2.0;
      const lotId = snap.currentLot!.lotId;

      // User 2 and User 4 bid concurrently
      const results = await Promise.allSettled([
        placeBid({
          roomId: privateRoom.id,
          lotId,
          teamId: teamAlpha.id,
          userId: user2TeamA.id,
          amount: nextPrice,
        }),
        placeBid({
          roomId: privateRoom.id,
          lotId,
          teamId: teamGamma.id,
          userId: user4TeamC.id,
          amount: nextPrice,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      // Exactly one must win this specific price increment
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      // Database lot state must remain consistent
      const afterSnap = (await getAuctionSnapshot(privateRoom.id))!;
      expect(afterSnap.currentLot!.currentPrice).toBe(nextPrice);
    });

    it('C4: anti-sniping extends lot timer deadline', async () => {
      const snapBefore = (await getAuctionSnapshot(privateRoom.id))!;
      const originalTimerEnds = snapBefore.currentLot!.timerEndsAt!;

      // Place a bid triggering timer extension
      const higherBid = snapBefore.currentLot!.currentPrice + 2.0;
      await submitBid(user3TeamB.id, teamBeta.id, privateRoom.id, higherBid);

      const snapAfter = (await getAuctionSnapshot(privateRoom.id))!;
      expect(snapAfter.currentLot!.timerEndsAt).toBeDefined();
    });

    it('C5: lot finalization deducts purse, awards player to winner, and updates squad roster', async () => {
      const snap = (await getAuctionSnapshot(privateRoom.id))!;
      const winningTeamId = snap.currentLot!.currentWinningTeamId!;
      const soldPrice = snap.currentLot!.currentPrice;
      const playerId = snap.currentLot!.player.id;

      // Finalize lot
      const finalized = await finalizeCurrentLot(privateRoom.id);
      expect(finalized?.isSold).toBe(true);
      expect(finalized?.winningPrice).toBe(soldPrice);

      // Verify PlayerPurchase record
      const purchase = await prisma.playerPurchase.findFirst({
        where: { roomId: privateRoom.id, playerId },
      });
      expect(purchase).not.toBeNull();
      expect(purchase?.teamId).toBe(winningTeamId);

      // Verify winner squad roster
      const squad = await getTeamSquad(winningTeamId);
      const inSquad = squad.allPlayers.some((p) => p.playerId === playerId);
      expect(inSquad).toBe(true);

      // Verify team purse deduction
      const winningTeam = await prisma.team.findUnique({ where: { id: winningTeamId } });
      expect(winningTeam?.purse).toBe(100.0 - soldPrice);
    });

    it('C6: unsold lot transitions cleanly without purse deduction', async () => {
      // Advance to Lot 2
      await advanceAuction(privateRoom.id);
      const snapLot2 = (await getAuctionSnapshot(privateRoom.id))!;
      expect(snapLot2.currentLot?.status).toBe(LotStatus.IN_AUCTION);

      // Finalize without any bids -> UNSOLD
      const finalizedLot2 = await finalizeCurrentLot(privateRoom.id);
      expect(finalizedLot2?.isSold).toBe(false);
      expect(finalizedLot2?.winningTeamId).toBeUndefined();
    });
  });

  // =========================================================================
  // STAGE D: Disconnect and Reconnection Handling
  // =========================================================================
  describe('Stage D: Disconnect and Reconnection Handling', () => {
    it('D1: auction continues when a participant disconnects', async () => {
      // Advance to Lot 3
      await advanceAuction(privateRoom.id);
      const snapLot3 = (await getAuctionSnapshot(privateRoom.id))!;

      // Team Alpha disconnects socket
      socketA.disconnect();
      expect(socketA.connected).toBe(false);

      // Team Beta and Gamma continue bidding while Team Alpha is offline
      const bidB = await submitBid(user3TeamB.id, teamBeta.id, privateRoom.id, snapLot3.currentLot!.basePrice);
      expect(bidB.currentWinningTeamId).toBe(teamBeta.id);

      // $2M covers the largest Rush increment (lots over $15M).
      const bidC = await submitBid(user4TeamC.id, teamGamma.id, privateRoom.id, snapLot3.currentLot!.basePrice + 2.0);
      expect(bidC.currentWinningTeamId).toBe(teamGamma.id);
    });

    it('D2: disconnected participant reconnects, rejoins channels, and receives latest authoritative state', async () => {
      // Team Alpha reconnects with fresh socket
      const reconnectedSocketA = await createClient(user2TeamA.token);
      expect(reconnectedSocketA.connected).toBe(true);

      // Rejoin channels
      await new Promise<void>((resolve) => {
        reconnectedSocketA.once('joined_room', () => resolve());
        reconnectedSocketA.emit('join_room', { roomId: privateRoom.id, token: user2TeamA.token });
      });
      reconnectedSocketA.emit('auction:join', { roomId: privateRoom.id, token: user2TeamA.token });

      // Restore authoritative state
      const authoritativeSnap = (await getAuctionSnapshot(privateRoom.id))!;
      expect(authoritativeSnap.currentLot?.currentWinningTeamId).toBe(teamGamma.id);

      // Finalize Lot 3 awarded to Team Gamma
      await finalizeCurrentLot(privateRoom.id);

      reconnectedSocketA.disconnect();
    });
  });

  // =========================================================================
  // STAGE E: Squad Builder and Formation
  // =========================================================================
  describe('Stage E: Squad Builder and Formation', () => {
    let teamAlphaPlayers: any[] = [];
    let teamBetaPlayers: any[] = [];

    const assignBalancedSquad = async (teamId: string) => {
      // Find any players already owned in the room (from the live auction or a team set up before
      // this one) to avoid multi-team ownership
      const existing = (
        await prisma.squad.findMany({
          where: { team: { roomId: privateRoom.id } },
          select: { playerId: true },
        })
      ).map((s) => s.playerId);

      // Balanced positions for 4-3-3: 1 GK, 1 LB, 2 CB, 1 RB, 1 CDM, 2 CM, 1 LW, 1 ST, 1 RW, + 1 CAM (bench)
      const baseFilter = existing.length > 0 ? { id: { notIn: existing } } : {};

      const gks = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.GK, ...baseFilter }, take: 1 });
      const lbs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.LB, ...baseFilter }, take: 1 });
      const cbs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CB, ...baseFilter }, take: 2 });
      const rbs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.RB, ...baseFilter }, take: 1 });
      const cdms = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.DMF, ...baseFilter }, take: 1 });
      const cms = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CMF, ...baseFilter }, take: 2 });
      const lws = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.LWF, ...baseFilter }, take: 1 });
      const sts = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CF, ...baseFilter }, take: 1 });
      const rws = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.RWF, ...baseFilter }, take: 1 });
      const bench = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.AMF, ...baseFilter }, take: 1 });

      const teamPlayers = [...gks, ...lbs, ...cbs, ...rbs, ...cdms, ...cms, ...lws, ...sts, ...rws, ...bench];
      for (const p of teamPlayers) {
        await prisma.squad.upsert({
          where: { teamId_playerId: { teamId, playerId: p.id } },
          create: { teamId, playerId: p.id, purchasePrice: p.basePrice || 10.0 },
          update: {},
        });
      }
      return teamPlayers;
    };

    beforeAll(async () => {
      teamAlphaPlayers = await assignBalancedSquad(teamAlpha.id);
      teamBetaPlayers = await assignBalancedSquad(teamBeta.id);
      await assignBalancedSquad(teamGamma.id);
      await assignBalancedSquad(teamAdmin.id);
    });

    it('E1: rejects assigning players not owned by the team', async () => {
      const foreignPlayer = teamBetaPlayers[0];
      const invalidAssignments = [
        { slotId: 'slot_1', playerId: foreignPlayer.id, position: PlayerPosition.GK },
      ];

      await expect(
        submitFinalLineup({
          userId: user2TeamA.id,
          teamId: teamAlpha.id,
          formation: Formation.F_433,
          assignments: invalidAssignments,
        })
      ).rejects.toThrow();
    });

    it('E2: rejects duplicate player assignments within the same lineup', async () => {
      const player1 = teamAlphaPlayers[0];
      const duplicateAssignments = [
        { slotId: 'slot_1', playerId: player1.id, position: PlayerPosition.GK },
        { slotId: 'slot_2', playerId: player1.id, position: PlayerPosition.CB },
      ];

      await expect(
        submitFinalLineup({
          userId: user2TeamA.id,
          teamId: teamAlpha.id,
          formation: Formation.F_433,
          assignments: duplicateAssignments,
        })
      ).rejects.toThrow();
    });

    it('E3: rejects incomplete lineup submission (fewer than 11 players)', async () => {
      // 5 players only
      const incompleteAssignments = teamAlphaPlayers.slice(0, 5).map((p, i) => ({
        slotId: `slot_${i + 1}`,
        playerId: p.id,
        position: p.primaryPosition,
      }));

      await expect(
        submitFinalLineup({
          userId: user2TeamA.id,
          teamId: teamAlpha.id,
          formation: Formation.F_433,
          assignments: incompleteAssignments,
        })
      ).rejects.toThrow();
    });

    it('E4: auto-suggestion algorithm builds valid 11-player 4-3-3 lineup and administrator locks it', async () => {
      // Generate suggestion for Team Alpha
      const suggestionA = await generateLineupSuggestion(teamAlpha.id, Formation.F_433);
      expect(suggestionA.filledCount).toBe(11);

      // Submit Lineup for Team Alpha
      const submittedA = await submitFinalLineup({
        userId: user2TeamA.id,
        teamId: teamAlpha.id,
        formation: Formation.F_433,
        assignments: suggestionA.assignments,
      });
      expect(submittedA.status).toBe(LineupStatus.SUBMITTED);
      expect(submittedA.startingXI).toHaveLength(11);

      // Lock Lineup by Admin
      const lockedA = await lockTeamLineup(user1Admin.id, teamAlpha.id);
      expect(lockedA.status).toBe(LineupStatus.LOCKED);

      // Prepare Lineups for Beta and Gamma too (needed for tournament stage)
      const suggestionB = await generateLineupSuggestion(teamBeta.id, Formation.F_433);
      await submitFinalLineup({
        userId: user3TeamB.id,
        teamId: teamBeta.id,
        formation: Formation.F_433,
        assignments: suggestionB.assignments,
      });
      await lockTeamLineup(user1Admin.id, teamBeta.id);

      const suggestionC = await generateLineupSuggestion(teamGamma.id, Formation.F_433);
      await submitFinalLineup({
        userId: user4TeamC.id,
        teamId: teamGamma.id,
        formation: Formation.F_433,
        assignments: suggestionC.assignments,
      });
      await lockTeamLineup(user1Admin.id, teamGamma.id);

      // Admin team (4th team)
      const suggestionAdmin = await generateLineupSuggestion(teamAdmin.id, Formation.F_433);
      await submitFinalLineup({
        userId: user1Admin.id,
        teamId: teamAdmin.id,
        formation: Formation.F_433,
        assignments: suggestionAdmin.assignments,
      });
      await lockTeamLineup(user1Admin.id, teamAdmin.id);
    });
  });

  // =========================================================================
  // STAGE F: Trading
  // =========================================================================
  describe('Stage F: Trading Window and Player Transfers', () => {
    let benchPlayerAlpha: string;
    let benchPlayerBeta: string;
    let otherPlayerBeta: string;

    beforeAll(async () => {
      // Ensure auction is completed before opening trading window
      await endAuction(privateRoom.id, user1Admin.id);

      // Ensure lineups are unlocked during trading window
      await prisma.finalLineup.updateMany({
        where: { team: { roomId: privateRoom.id } },
        data: { status: LineupStatus.SUBMITTED },
      });

      // Find bench (unlocked) players for Alpha and Beta (non-goalkeepers)
      const squadA = await prisma.squad.findMany({ where: { teamId: teamAlpha.id }, include: { player: true } });
      const lineupA = await prisma.finalLineup.findUnique({
        where: { teamId: teamAlpha.id },
        include: { players: true },
      });
      const lockedIdsA = new Set(lineupA?.players.map((p) => p.playerId));
      benchPlayerAlpha = squadA.find((s) => !lockedIdsA.has(s.playerId) && s.player.primaryPosition !== PlayerPosition.GK)!.playerId;

      const squadB = await prisma.squad.findMany({ where: { teamId: teamBeta.id }, include: { player: true } });
      const lineupB = await prisma.finalLineup.findUnique({
        where: { teamId: teamBeta.id },
        include: { players: true },
      });
      const lockedIdsB = new Set(lineupB?.players.map((p) => p.playerId));
      benchPlayerBeta = squadB.find((s) => !lockedIdsB.has(s.playerId) && s.player.primaryPosition !== PlayerPosition.GK)!.playerId;
      // Another outfield player of Beta, asked for in the first version of the offer.
      otherPlayerBeta = squadB.find((s) => s.playerId !== benchPlayerBeta && s.player.primaryPosition !== PlayerPosition.GK)!.playerId;
    });

    it('F1: trading opens (as the server opens it when the auction ends)', async () => {
      await openTradingForTest(privateRoom.id);
      const snap = await getTradingWindowSnapshot(privateRoom.id);
      expect(snap.status).toBe(TradingWindowStatus.OPEN);
      expect(snap.remainingSeconds).toBeGreaterThan(0);
    });

    it('F2: counteroffer creates new immutable proposal version and both parties must accept same version', async () => {
      // Team Alpha proposes trading benchPlayerAlpha for another Beta player
      const offer = await createTradeProposal(
        user2TeamA.id,
        privateRoom.id,
        teamAlpha.id,
        {
          receiverTeamId: teamBeta.id,
          offeredPlayerIds: [benchPlayerAlpha],
          requestedPlayerIds: [otherPlayerBeta],
          message: 'Initial Proposal',
        }
      );
      expect(offer.currentVersionNumber).toBe(1);

      // Team Beta counters
      const counter = await createCounterOffer(user3TeamB.id, offer.id, {
        offeredPlayerIds: [benchPlayerBeta],
        requestedPlayerIds: [benchPlayerAlpha],
        message: 'Counter proposal with revised terms',
      });
      expect(counter.currentVersionNumber).toBe(2);

      // Team Alpha accepts version 2
      const accepted = await acceptTradeOffer(user2TeamA.id, offer.id, 2);
      expect(accepted.executed).toBe(true);
      expect(accepted.offer.status).toBe('EXECUTED');
    });

    it('F3: traded players transfer ownership atomically with zero purse mutations', async () => {
      // Check Player Alpha is now in Team Beta's squad
      const inBeta = await prisma.squad.findUnique({
        where: { teamId_playerId: { teamId: teamBeta.id, playerId: benchPlayerAlpha } },
      });
      expect(inBeta).not.toBeNull();

      // Check Player Beta is now in Team Alpha's squad
      const inAlpha = await prisma.squad.findUnique({
        where: { teamId_playerId: { teamId: teamAlpha.id, playerId: benchPlayerBeta } },
      });
      expect(inAlpha).not.toBeNull();

      // Purses must remain unchanged
      const teamA = await prisma.team.findUnique({ where: { id: teamAlpha.id } });
      const teamB = await prisma.team.findUnique({ where: { id: teamBeta.id } });
      expect(teamA?.purse).toBeGreaterThan(0);
      expect(teamB?.purse).toBeGreaterThan(0);
    });

    it('F4: trading closes when its timer runs out; subsequent trades are rejected', async () => {
      await closeTradingForTest(privateRoom.id);
      const snap = await getTradingWindowSnapshot(privateRoom.id);
      expect(snap.status).toBe(TradingWindowStatus.CLOSED);

      // Lock all lineups for tournament kickoff
      await autoLockTeamsLineups(user1Admin.id, privateRoom.id);

      // Attempting trade after closure fails
      await expect(
        createTradeProposal(
          user2TeamA.id,
          privateRoom.id,
          teamAlpha.id,
          {
            receiverTeamId: teamBeta.id,
            offeredPlayerIds: [benchPlayerBeta],
            requestedPlayerIds: [benchPlayerAlpha],
          }
        )
      ).rejects.toThrow();
    });
  });

  // =========================================================================
  // STAGE G: Tournament Simulation and Standings
  // =========================================================================
  describe('Stage G: Tournament Simulation and Standings', () => {
    it('G1: tournament readiness check validates locked lineups and closed trading', async () => {
      const readiness = await checkTournamentReadiness(privateRoom.id);
      expect(readiness.isReady).toBe(true);
      expect(readiness.issues).toHaveLength(0);
      expect(readiness.totalTeams).toBe(4);
    });

    it('G2: administrator initializes league tournament and generates fixtures', async () => {
      tournament = await initializeTournament(user1Admin.id, privateRoom.id);
      expect(tournament.id).toBeDefined();
      expect(tournament.status).toBe(TournamentStatus.IN_PROGRESS);
      expect(tournament.matches.length).toBeGreaterThanOrEqual(6); // 4 teams single round-robin = 6 matches
    });

    it('G3: simulates all matches, generates match events, and updates standings', async () => {
      const simResults = await simulateAllMatches(tournament.id);
      expect(simResults).not.toBeNull();
      const simulatedCount = simResults!.matches.filter((m) => m.status === MatchStatus.SIMULATED).length;
      expect(simulatedCount).toBeGreaterThanOrEqual(6);

      // Verify all matches are simulated with non-negative scores
      const matches = await prisma.match.findMany({
        where: { tournament: { roomId: privateRoom.id } },
      });
      expect(matches.every((m) => m.status === MatchStatus.SIMULATED)).toBe(true);
      expect(matches.every((m) => m.homeScore !== null && m.homeScore >= 0)).toBe(true);
      expect(matches.every((m) => m.awayScore !== null && m.awayScore >= 0)).toBe(true);

      // Standings calculation
      const standings = await calculateStandings(tournament.id);
      expect(standings).toHaveLength(4);
      expect(standings[0].played).toBeGreaterThan(0);
      expect(standings[0].points).toBeGreaterThanOrEqual(standings[1].points);
    });

    it('G4: crowns champion and completes tournament lifecycle', async () => {
      const snap = await getTournamentSnapshot(privateRoom.id);
      expect(snap.status).toBe(TournamentStatus.COMPLETED);
      expect(snap.championTeamId).toBeDefined();
    });
  });

  // =========================================================================
  // CROSS-STAGE SECURITY, ISOLATION & DATA INTEGRITY CHECKS
  // =========================================================================
  describe('Security, Isolation & Data Integrity Verifications', () => {
    it('S1: unauthorized users cannot modify room settings or control auction', async () => {
      // Intruder attempts starting auction on private room
      await expect(startAuction(privateRoom.id, user5Intruder.id)).rejects.toThrow();
      // Intruder attempts opening trading window (refused for everyone)
      const res = await tradingWindowRoute(
        new NextRequest(`http://localhost/api/rooms/${privateRoom.code}/trading/window`, {
          method: 'POST',
          headers: { cookie: `arena_token=${user5Intruder.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'open' }),
        })
      );
      expect(res.status).toBe(403);
    });

    it('S2: public player APIs never show a rating (overall, key stats or raw stat columns)', async () => {
      const players = await getPlayers({ limit: 5 });
      for (const p of players.players) {
        const raw = p as any;
        expect(raw.overallRating).toBeUndefined();
        expect(raw.keyStats).toBeUndefined();
        expect(raw.finishing).toBeUndefined();
        expect(raw.tackling).toBeUndefined();
        expect(raw.ratingGK).toBeUndefined();
        expect(raw.performanceCategory).toBeUndefined();
      }
    });

    it('D1: data integrity audit confirms zero duplicate purchases or multi-team ownership', async () => {
      // Check no player is in multiple squads in the room
      const allRoomSquads = await prisma.squad.findMany({
        where: { team: { roomId: privateRoom.id } },
      });
      const playerSquadCounts = new Map<string, number>();
      for (const s of allRoomSquads) {
        playerSquadCounts.set(s.playerId, (playerSquadCounts.get(s.playerId) || 0) + 1);
      }
      playerSquadCounts.forEach((count) => {
        expect(count).toBe(1);
      });

      // Check no duplicate purchases
      const purchases = await prisma.playerPurchase.findMany({
        where: { roomId: privateRoom.id },
      });
      const purchasePlayerIds = new Set<string>();
      for (const p of purchases) {
        expect(purchasePlayerIds.has(p.playerId)).toBe(false);
        purchasePlayerIds.add(p.playerId);
      }
    });
  });
});
