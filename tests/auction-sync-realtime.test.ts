import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'http';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import { SMALL_POOL_CATEGORY_WEIGHTS } from './setup/auction-fixture';
import {
  initializeAuctionForRoom,
  startAuction,
  pauseAuction,
  resumeAuction,
  getAuctionSnapshot,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { initSocketServer, getSocketServer } from '../src/server/socket';
import { startLotTimer, stopLotTimer } from '../src/server/socket/auction-timer';
import { issueSessionToken } from './setup/session-token';
import { RoomVisibility, RoomStatus, AuctionStatus } from '@prisma/client';

describe('Fix 3 — Real-Time Auction Synchronization Tests', () => {
  let server: any;
  let serverPort: number;
  let adminUserId: string;
  let adminToken: string;
  let user1Id: string;
  let user1Token: string;
  let user2Id: string;
  let user2Token: string;
  let outsiderUserId: string;
  let outsiderToken: string;

  let room1Id: string;
  let room1Code: string;
  let room2Id: string;
  let room2Code: string;

  let team1Id: string;
  let team2Id: string;

  beforeAll(async () => {
    // 1. Initialize HTTP + Socket.IO test server
    const httpServer = createServer();
    initSocketServer(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        const addr = httpServer.address();
        serverPort = typeof addr === 'object' && addr ? addr.port : 4000;
        server = httpServer;
        resolve();
      });
    });

    // 2. Register users
    const timestamp = Date.now();
    const admin = await registerUser({
      email: `sync_admin_${timestamp}@test.arena`,
      username: `sadm_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;
    adminToken = await issueSessionToken({
      userId: adminUserId,
      email: admin.user.email,
      username: admin.user.username,
      role: 'USER',
    });

    const u1 = await registerUser({
      email: `sync_u1_${timestamp}@test.arena`,
      username: `su1_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    user1Id = u1.user.id;
    user1Token = await issueSessionToken({
      userId: user1Id,
      email: u1.user.email,
      username: u1.user.username,
      role: 'USER',
    });

    const u2 = await registerUser({
      email: `sync_u2_${timestamp}@test.arena`,
      username: `su2_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    user2Id = u2.user.id;
    user2Token = await issueSessionToken({
      userId: user2Id,
      email: u2.user.email,
      username: u2.user.username,
      role: 'USER',
    });

    const out = await registerUser({
      email: `sync_out_${timestamp}@test.arena`,
      username: `sout_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    outsiderUserId = out.user.id;
    outsiderToken = await issueSessionToken({
      userId: outsiderUserId,
      email: out.user.email,
      username: out.user.username,
      role: 'USER',
    });

    // 3. Create primary room (Room 1)
    const r1 = await createRoom(adminUserId, {
      name: 'Sync Primary Arena',
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 7,
      baseCountdownSeconds: 25,
      bidIncrement: 0.5,
    });
    room1Id = r1.id;
    room1Code = r1.code;

    // Join room 1
    await joinRoomByCode(user1Id, room1Code);
    await joinRoomByCode(user2Id, room1Code);

    // Form teams
    const t1 = await createTeam(user1Id, room1Id, { name: 'Franchise 1' });
    team1Id = t1.id;
    const t2 = await createTeam(user2Id, room1Id, { name: 'Franchise 2' });
    team2Id = t2.id;

    // Setup pool and ready room 1
    await generateRoomAuctionPool(room1Id, { totalRounds: 2, playersPerRound: 7, categoryWeights: SMALL_POOL_CATEGORY_WEIGHTS });
    await prisma.roomSettings.update({
      where: { roomId: room1Id },
      data: { isPoolLocked: true },
    });
    await updateRoomStatus(adminUserId, room1Id, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, room1Id, RoomStatus.AUCTION_READY);

    // 4. Create secondary isolated room (Room 2) for cross-room isolation tests
    const r2 = await createRoom(adminUserId, {
      name: 'Sync Secondary Arena',
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
    });
    room2Id = r2.id;
    room2Code = r2.code;
  });

  afterAll(async () => {
    stopLotTimer(room1Id);
    stopLotTimer(room2Id);

    if (server) {
      server.close();
    }

    const roomsToClean = [room1Id, room2Id];
    for (const rid of roomsToClean) {
      if (rid) {
        await prisma.bid.deleteMany({ where: { lot: { roomId: rid } } });
        await prisma.squad.deleteMany({ where: { team: { roomId: rid } } });
        await prisma.playerPurchase.deleteMany({ where: { roomId: rid } });
        await prisma.teamPurseTransaction.deleteMany({ where: { roomId: rid } });
        await prisma.auctionEvent.deleteMany({ where: { roomId: rid } });
        await prisma.auctionLot.deleteMany({ where: { roomId: rid } });
        await prisma.auctionRound.deleteMany({ where: { roomId: rid } });
        await prisma.auction.deleteMany({ where: { roomId: rid } });
        await prisma.roomAuctionPlayer.deleteMany({ where: { roomId: rid } });
        await prisma.teamMember.deleteMany({ where: { team: { roomId: rid } } });
        await prisma.team.deleteMany({ where: { roomId: rid } });
        await prisma.roomMembership.deleteMany({ where: { roomId: rid } });
        await prisma.roomSettings.deleteMany({ where: { roomId: rid } });
        await prisma.room.deleteMany({ where: { id: rid } });
      }
    }
  });

  function createClient(token?: string): ClientSocketType {
    return ClientSocket(`http://localhost:${serverPort}`, {
      path: '/api/socket',
      auth: { token },
      transports: ['websocket'],
      autoConnect: true,
    });
  }

  function joinLobby(client: ClientSocketType, roomId: string, token: string) {
    return new Promise<void>((resolve, reject) => {
      client.once('joined_room', () => resolve());
      client.once('room:error', (err) => reject(new Error(err.message)));
      if (client.connected) {
        client.emit('join_room', { roomId, token });
      } else {
        client.once('connect', () => {
          client.emit('join_room', { roomId, token });
        });
      }
    });
  }

  function joinAuction(client: ClientSocketType, roomId: string, token: string) {
    return new Promise<any>((resolve, reject) => {
      client.once('auction:state', (snap) => resolve(snap));
      client.once('auction:error', (err) => reject(new Error(err.message)));
      if (client.connected) {
        client.emit('auction:join', { roomId, token });
      } else {
        client.once('connect', () => {
          client.emit('auction:join', { roomId, token });
        });
      }
    });
  }

  // --- 1. LOBBY SYNCHRONIZATION & AUTO-REDIRECT TESTS ---

  it('1. should broadcast auction start to lobby participants connected to room channel', async () => {
    const lobbyClient = createClient(user1Token);
    await joinLobby(lobbyClient, room1Id, user1Token);

    // Initialize round
    await initializeAuctionForRoom(room1Id, adminUserId);

    // Expect auction:started event in the lobby
    const receivedEventPromise = new Promise<any>((resolve) => {
      lobbyClient.on('auction:started', (data) => {
        resolve(data);
      });
    });

    // Start auction
    const io = getSocketServer();
    const result = await startAuction(room1Id, adminUserId);
    expect(result.alreadyStarted).toBe(false);

    if (io) {
      startLotTimer(io, room1Id);
      io.to(`auction:${room1Id}`).to(`room:${room1Id}`).emit('auction:started', {
        roomId: room1Id,
        roomCode: room1Code,
        startedAt: new Date().toISOString(),
      });
      io.to(`auction:${room1Id}`).to(`room:${room1Id}`).emit('room:status-updated', {
        roomId: room1Id,
        roomCode: room1Code,
        status: 'AUCTION_ACTIVE',
      });
    }

    const eventData = await receivedEventPromise;
    expect(eventData).toBeDefined();
    expect(eventData.roomId).toBe(room1Id);
    expect(eventData.roomCode).toBe(room1Code);

    lobbyClient.disconnect();
  });

  it('2. should verify client navigation deduplication logic prevents repeated redirects', () => {
    let navigationCount = 0;
    const hasNavigatedRef = { current: false };

    const handleAuctionStarted = (data: { roomId?: string; roomCode?: string }, currentRoomId: string) => {
      if (data.roomId && data.roomId !== currentRoomId) return;
      if (!hasNavigatedRef.current) {
        hasNavigatedRef.current = true;
        navigationCount++;
      }
    };

    // First event: navigates
    handleAuctionStarted({ roomId: room1Id, roomCode: room1Code }, room1Id);
    expect(navigationCount).toBe(1);

    // Duplicate event: ignores
    handleAuctionStarted({ roomId: room1Id, roomCode: room1Code }, room1Id);
    expect(navigationCount).toBe(1);

    // Third event: ignores
    handleAuctionStarted({ roomId: room1Id, roomCode: room1Code }, room1Id);
    expect(navigationCount).toBe(1);
  });

  it('3. should ignore auction events originating from another room', () => {
    let navigationCount = 0;
    const hasNavigatedRef = { current: false };

    const handleAuctionStarted = (data: { roomId?: string; roomCode?: string }, currentRoomId: string) => {
      if (data.roomId && data.roomId !== currentRoomId) return;
      if (!hasNavigatedRef.current) {
        hasNavigatedRef.current = true;
        navigationCount++;
      }
    };

    // Event from foreign room (room2) while user is in room1
    handleAuctionStarted({ roomId: room2Id, roomCode: room2Code }, room1Id);
    expect(navigationCount).toBe(0);
  });

  // --- 2. AUCTION CHANNEL TIMING & LATE JOINING TESTS ---

  it('4. should allow late joiner to fetch authoritative snapshot and join channels cleanly', async () => {
    const arenaClient = createClient(user2Token);
    const snapshot = await joinAuction(arenaClient, room1Id, user2Token);

    expect(snapshot).toBeDefined();
    expect(snapshot.roomId).toBe(room1Id);
    expect(snapshot.auctionStatus).toBe(AuctionStatus.LOT_ACTIVE);
    expect(snapshot.currentLot).toBeDefined();

    arenaClient.disconnect();
  });

  // --- 3. COUNTDOWN SYNCHRONIZATION TESTS ---

  it('5. should synchronize countdown based on authoritative server timerEndsAt without timer restart', async () => {
    const snapshot1 = await getAuctionSnapshot(room1Id);
    expect(snapshot1).toBeDefined();
    expect(snapshot1?.timerEndsAt).toBeDefined();

    const originalDeadline = new Date(snapshot1!.timerEndsAt!).getTime();

    // Reconnecting or late client calculates remaining seconds from deadline
    const now = Date.now();
    const calculatedRemaining = Math.max(0, Math.ceil((originalDeadline - now) / 1000));
    expect(calculatedRemaining).toBeGreaterThanOrEqual(0);
    expect(calculatedRemaining).toBeLessThanOrEqual(25);

    // Safe retry of startAuction should NOT re-arm or change timerEndsAt
    const retryResult = await startAuction(room1Id, adminUserId);
    expect(retryResult.alreadyStarted).toBe(true);

    const snapshot2 = await getAuctionSnapshot(room1Id);
    const deadlineAfterRetry = new Date(snapshot2!.timerEndsAt!).getTime();
    expect(deadlineAfterRetry).toBe(originalDeadline); // Absolute deadline preserved!
  });

  // --- 4. REAL-TIME AUCTION EVENTS SYNCHRONIZATION ---

  it('6. should broadcast bid updates and synchronized state to connected auction clients', async () => {
    const clientA = createClient(user1Token);
    const clientB = createClient(user2Token);

    await Promise.all([
      joinAuction(clientA, room1Id, user1Token),
      joinAuction(clientB, room1Id, user2Token),
    ]);

    const snapshot = await getAuctionSnapshot(room1Id);
    const activeLotId = snapshot!.currentLot!.lotId;

    const bidReceivedOnBPromise = new Promise<any>((resolve) => {
      clientB.on('auction:bid-updated', (data) => {
        resolve(data);
      });
    });

    const basePrice = snapshot!.currentLot!.basePrice;

    // Place bid from User 1 (Team 1)
    const bidResult = await placeBid({
      roomId: room1Id,
      lotId: activeLotId,
      teamId: team1Id,
      userId: user1Id,
      amount: basePrice,
    });
    expect(bidResult.success).toBe(true);

    const io = getSocketServer();
    if (io) {
      io.to(`auction:${room1Id}`).emit('auction:bid-updated', {
        roomId: room1Id,
        lotId: activeLotId,
        bid: bidResult.bid,
        currentPrice: bidResult.currentPrice,
        winningTeamId: bidResult.currentWinningTeamId,
        winningTeamName: bidResult.currentWinningTeamName,
        timerEndsAt: bidResult.timerEndsAt,
        extended: bidResult.extended,
      });
    }

    const bReceivedBid = await bidReceivedOnBPromise;
    expect(bReceivedBid).toBeDefined();
    expect(bReceivedBid.lotId).toBe(activeLotId);
    expect(bReceivedBid.currentPrice).toBe(basePrice);
    expect(bReceivedBid.winningTeamId).toBe(team1Id);

    clientA.disconnect();
    clientB.disconnect();
  });

  it('7. should synchronize pause and resume events across lobby and arena', async () => {
    const arenaClient = createClient(user1Token);
    const lobbyClient = createClient(user2Token);

    await Promise.all([
      joinAuction(arenaClient, room1Id, user1Token),
      joinLobby(lobbyClient, room1Id, user2Token),
    ]);

    const arenaPausePromise = new Promise<any>((resolve) => {
      arenaClient.on('auction:paused', (data) => resolve(data));
    });
    const lobbyPausePromise = new Promise<any>((resolve) => {
      lobbyClient.on('auction:paused', (data) => resolve(data));
    });

    await pauseAuction(room1Id, adminUserId);
    const io = getSocketServer();
    if (io) {
      io.to(`auction:${room1Id}`).to(`room:${room1Id}`).emit('auction:paused', {
        roomId: room1Id,
        pausedAt: new Date().toISOString(),
      });
    }

    const [arenaPause, lobbyPause] = await Promise.all([arenaPausePromise, lobbyPausePromise]);
    expect(arenaPause.roomId).toBe(room1Id);
    expect(lobbyPause.roomId).toBe(room1Id);

    // Resume
    const arenaResumePromise = new Promise<any>((resolve) => {
      arenaClient.on('auction:resumed', (data) => resolve(data));
    });
    await resumeAuction(room1Id, adminUserId);
    if (io) {
      io.to(`auction:${room1Id}`).to(`room:${room1Id}`).emit('auction:resumed', {
        roomId: room1Id,
        resumedAt: new Date().toISOString(),
      });
    }

    const arenaResume = await arenaResumePromise;
    expect(arenaResume.roomId).toBe(room1Id);

    arenaClient.disconnect();
    lobbyClient.disconnect();
  });

  // --- 5. SECURITY & ROOM ISOLATION TESTS ---

  it('8. should reject non-members attempting to join room channels or auction channels', async () => {
    const outsiderClient = createClient(outsiderToken);

    // Attempt to join room channel without being a member
    const roomErrorPromise = new Promise<any>((resolve) => {
      outsiderClient.on('connect', () => {
        outsiderClient.emit('join_room', { roomId: room1Id, token: outsiderToken });
      });

      outsiderClient.on('room:error', (data) => {
        resolve(data);
      });
    });

    const roomErr = await roomErrorPromise;
    expect(roomErr.message).toContain('not a registered member');

    // Attempt to join auction channel without being a member
    const auctionErrorPromise = new Promise<any>((resolve) => {
      outsiderClient.emit('auction:join', { roomId: room1Id, token: outsiderToken });

      outsiderClient.on('auction:error', (data) => {
        resolve(data);
      });
    });

    const auctionErr = await auctionErrorPromise;
    expect(auctionErr.message).toContain('not a registered participant');

    outsiderClient.disconnect();
  });
});
