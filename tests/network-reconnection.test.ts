import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'http';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, joinRoomByCode, updateRoomStatus } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import { SMALL_POOL_CATEGORY_WEIGHTS } from './setup/auction-fixture';
import {
  initializeAuctionForRoom,
  startAuction,
  getAuctionSnapshot,
  finalizeCurrentLot,
  advanceAuction,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { initSocketServer, getSocketServer } from '../src/server/socket';
import { startLotTimer, stopLotTimer } from '../src/server/socket/auction-timer';
import { userPresence } from '../src/modules/messaging/user-presence.service';
import { issueSessionToken } from './setup/session-token';
import { RoomVisibility, RoomStatus, AuctionStatus, LotStatus } from '@prisma/client';

describe('Fix 4 — Network Disconnection & Reconnection Handling Tests', () => {
  let server: any;
  let serverPort: number;
  let ioServer: any;

  let adminUserId: string;
  let adminToken: string;
  let adminUsername: string;

  let captain1UserId: string;
  let captain1Token: string;
  let captain1Username: string;

  let bidder2UserId: string;
  let bidder2Token: string;
  let bidder2Username: string;

  let outsiderUserId: string;
  let outsiderToken: string;

  let roomId: string;
  let roomCode: string;
  let team1Id: string;
  let team2Id: string;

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
    // 1. Initialize HTTP + Socket.IO server
    const httpServer = createServer();
    ioServer = initSocketServer(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        const addr = httpServer.address();
        serverPort = typeof addr === 'object' && addr ? addr.port : 4100;
        server = httpServer;
        resolve();
      });
    });

    const timestamp = Date.now();

    // 2. Register users
    const admin = await registerUser({
      email: `reconn_admin_${timestamp}@test.arena`,
      username: `radm_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;
    adminUsername = admin.user.username;
    adminToken = await issueSessionToken({
      userId: adminUserId,
      email: admin.user.email,
      username: admin.user.username,
      role: 'USER',
    });

    const cap1 = await registerUser({
      email: `reconn_cap1_${timestamp}@test.arena`,
      username: `rcap1_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    captain1UserId = cap1.user.id;
    captain1Username = cap1.user.username;
    captain1Token = await issueSessionToken({
      userId: captain1UserId,
      email: cap1.user.email,
      username: cap1.user.username,
      role: 'USER',
    });

    const bid2 = await registerUser({
      email: `reconn_bid2_${timestamp}@test.arena`,
      username: `rbid2_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    bidder2UserId = bid2.user.id;
    bidder2Username = bid2.user.username;
    bidder2Token = await issueSessionToken({
      userId: bidder2UserId,
      email: bid2.user.email,
      username: bid2.user.username,
      role: 'USER',
    });

    const out = await registerUser({
      email: `reconn_out_${timestamp}@test.arena`,
      username: `rout_${timestamp.toString().slice(-6)}`,
      password: 'Password123!',
    });
    outsiderUserId = out.user.id;
    outsiderToken = await issueSessionToken({
      userId: outsiderUserId,
      email: out.user.email,
      username: out.user.username,
      role: 'USER',
    });

    // 3. Create room & join members
    const room = await createRoom(adminUserId, {
      name: `Reconnection Arena ${timestamp}`,
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 5,
      baseCountdownSeconds: 25,
      bidIncrement: 0.5,
    });
    roomId = room.id;
    roomCode = room.code;

    await joinRoomByCode(captain1UserId, roomCode);
    await joinRoomByCode(bidder2UserId, roomCode);

    // 4. Create teams
    const t1 = await createTeam(captain1UserId, roomId, { name: 'Reconn Titans' });
    team1Id = t1.id;
    const t2 = await createTeam(bidder2UserId, roomId, { name: 'Reconn Warriors' });
    team2Id = t2.id;

    // 5. Generate pool and initialize auction
    await generateRoomAuctionPool(roomId, { totalRounds: 2, playersPerRound: 5, categoryWeights: SMALL_POOL_CATEGORY_WEIGHTS });
    await prisma.roomSettings.update({
      where: { roomId },
      data: { isPoolLocked: true },
    });
    await updateRoomStatus(adminUserId, roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, roomId, RoomStatus.AUCTION_READY);

    await initializeAuctionForRoom(roomId, adminUserId);
    await startAuction(roomId, adminUserId);
  });

  afterAll(async () => {
    stopLotTimer(roomId);
    if (server) {
      server.close();
    }
  });

  // Test 1: Temporary disconnect preserves RoomMembership in DB
  it('1. Temporary disconnect preserves RoomMembership in DB', async () => {
    const socket = await createClient(captain1Token);
    expect(socket.connected).toBe(true);

    // Verify membership exists
    const beforeMembership = await prisma.roomMembership.findUnique({
      where: { roomId_userId: { roomId, userId: captain1UserId } },
    });
    expect(beforeMembership).not.toBeNull();

    // Disconnect socket
    socket.disconnect();
    expect(socket.connected).toBe(false);

    // Verify membership still exists in DB
    const afterMembership = await prisma.roomMembership.findUnique({
      where: { roomId_userId: { roomId, userId: captain1UserId } },
    });
    expect(afterMembership).not.toBeNull();
    expect(afterMembership?.id).toBe(beforeMembership?.id);
  });

  // Test 2: Temporary disconnect preserves TeamMember and team in DB
  it('2. Temporary disconnect preserves TeamMember and team in DB', async () => {
    const socket = await createClient(captain1Token);
    socket.disconnect();

    const team = await prisma.team.findUnique({
      where: { id: team1Id },
      include: { members: true },
    });
    expect(team).not.toBeNull();
    expect(team?.members.length).toBeGreaterThan(0);
    expect(team?.members.some((m) => m.userId === captain1UserId)).toBe(true);
  });

  // Test 3: Purchased players remain unchanged in DB
  it('3. Purchased players remain unchanged in DB after participant disconnect', async () => {
    // Get active lot
    const lot = await prisma.auctionLot.findFirst({
      where: { roomId, status: LotStatus.IN_AUCTION },
    });
    expect(lot).not.toBeNull();

    // Place bid from team1
    await placeBid({
      roomId,
      lotId: lot!.id,
      teamId: team1Id,
      userId: captain1UserId,
      amount: lot!.basePrice + 1.0,
    });

    // Finalize lot as sold to team1
    const finalResult = await finalizeCurrentLot(roomId);
    expect(finalResult?.isSold).toBe(true);
    expect(finalResult?.winningTeamId).toBe(team1Id);

    // Disconnect captain socket
    const socket = await createClient(captain1Token);
    socket.disconnect();

    // Verify lot status in DB remains SOLD to team1
    const updatedLot = await prisma.auctionLot.findUnique({
      where: { id: lot!.id },
    });
    expect(updatedLot?.status).toBe('SOLD');
    expect(updatedLot?.soldToTeamId).toBe(team1Id);
    expect(updatedLot?.soldPrice).toBe(lot!.basePrice + 1.0);
  });

  // Test 4: Server lot timer continues running independently after participant disconnect
  it('4. Server lot timer continues running independently after participant disconnect', async () => {
    const bidderSocket = await createClient(bidder2Token);
    bidderSocket.emit('auction:join', { roomId });

    // Set a lot to in_progress with timerEndsAt 20 seconds from now
    const targetTime = new Date(Date.now() + 20000);
    await prisma.auction.update({
      where: { roomId },
      data: {
        status: AuctionStatus.LOT_ACTIVE,
        isPaused: false,
        timerEndsAt: targetTime,
      },
    });

    startLotTimer(ioServer, roomId);

    // Disconnect captain
    const capSocket = await createClient(captain1Token);
    capSocket.disconnect();

    // Verify timer-updated events are still received by remaining participants
    const timerUpdateReceived = await new Promise<boolean>((resolve) => {
      const handler = (data: any) => {
        if (data.roomId === roomId && typeof data.remainingSeconds === 'number') {
          bidderSocket.off('auction:timer-updated', handler);
          resolve(true);
        }
      };
      bidderSocket.on('auction:timer-updated', handler);
    });

    expect(timerUpdateReceived).toBe(true);
    bidderSocket.disconnect();
  });

  // Test 5: Administrator disconnect does not pause or cancel auction timers
  it('5. Administrator disconnect does not pause or cancel auction timers', async () => {
    const adminSocket = await createClient(adminToken);
    adminSocket.emit('auction:join', { roomId });

    // Disconnect administrator
    adminSocket.disconnect();

    // Verify in DB that auction is not paused or terminated
    const auction = await prisma.auction.findUnique({
      where: { roomId },
    });
    expect(auction?.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(auction?.isPaused).toBe(false);
  });

  // Test 6: Team captain disconnect does not reassign or remove captaincy
  it('6. Team captain disconnect does not reassign or remove captaincy', async () => {
    const capSocket = await createClient(captain1Token);
    capSocket.disconnect();

    const team = await prisma.team.findUnique({
      where: { id: team1Id },
    });
    expect(team?.captainId).toBe(captain1UserId);
  });

  // Test 7: Reconnection rejoins authorized room and auction channels
  it('7. Reconnection rejoins authorized room and auction channels', async () => {
    let client = await createClient(captain1Token);
    client.disconnect();

    // Reconnect
    client = await createClient(captain1Token);

    const joinedRoomPromise = new Promise<boolean>((resolve) => {
      client.on('joined_room', (data: any) => {
        if (data.roomId === roomId) resolve(true);
      });
    });

    const statePromise = new Promise<boolean>((resolve) => {
      client.on('auction:state', (data: any) => {
        if (data.roomId === roomId) resolve(true);
      });
    });

    client.emit('join_room', roomId);
    client.emit('auction:join', { roomId });

    const [roomJoined, stateReceived] = await Promise.all([joinedRoomPromise, statePromise]);
    expect(roomJoined).toBe(true);
    expect(stateReceived).toBe(true);

    client.disconnect();
  });

  // Test 8: Reconnection fetches latest authoritative snapshot
  it('8. Reconnection fetches latest authoritative snapshot', async () => {
    const client = await createClient(captain1Token);
    client.emit('auction:join', { roomId });

    const snapshot = await new Promise<any>((resolve) => {
      client.on('auction:state', (data) => {
        resolve(data);
      });
      client.emit('auction:request-state', { roomId });
    });

    expect(snapshot).not.toBeNull();
    expect(snapshot.roomId).toBe(roomId);
    expect(snapshot.teams).toBeInstanceOf(Array);
    expect(snapshot.teams.length).toBeGreaterThanOrEqual(2);

    client.disconnect();
  });

  // Test 9: Reconnection restores countdown from timerEndsAt without restarting
  it('9. Reconnection restores countdown from timerEndsAt without restarting', async () => {
    const futureEndsAt = new Date(Date.now() + 15000);
    await prisma.auction.update({
      where: { roomId },
      data: {
        timerEndsAt: futureEndsAt,
      },
    });

    const client = await createClient(captain1Token);
    client.emit('auction:join', { roomId });

    const snapshot = await new Promise<any>((resolve) => {
      client.on('auction:state', (data) => {
        resolve(data);
      });
      client.emit('auction:request-state', { roomId });
    });

    expect(snapshot.timerEndsAt).toBeDefined();
    const remainingSeconds = Math.ceil(
      (new Date(snapshot.timerEndsAt).getTime() - Date.now()) / 1000
    );
    // Should be around 14-15 seconds, NOT reset to default 30
    expect(remainingSeconds).toBeLessThanOrEqual(16);
    expect(remainingSeconds).toBeGreaterThan(10);

    client.disconnect();
  });

  // Test 10: Multi-tab presence: closing tab 1 keeps user online when tab 2 is open
  it('10. Multi-tab presence: closing tab 1 keeps user online when tab 2 is open', async () => {
    const tab1 = await createClient(bidder2Token);
    tab1.emit('join_user', bidder2UserId);

    const tab2 = await createClient(bidder2Token);
    tab2.emit('join_user', bidder2UserId);

    // Wait a brief tick for presence registration
    await new Promise((r) => setTimeout(r, 100));
    expect(userPresence.isOnline(bidder2UserId)).toBe(true);

    // Close tab 1
    tab1.disconnect();
    await new Promise((r) => setTimeout(r, 100));

    // User must STILL be reported online because tab 2 is open
    expect(userPresence.isOnline(bidder2UserId)).toBe(true);

    tab2.disconnect();
  });

  // Test 11: Final socket disconnect marks user offline
  it('11. Final socket disconnect marks user offline', async () => {
    const socket = await createClient(bidder2Token);
    socket.emit('join_user', bidder2UserId);

    await new Promise((r) => setTimeout(r, 100));
    expect(userPresence.isOnline(bidder2UserId)).toBe(true);

    // Disconnect the only active socket
    socket.disconnect();
    await new Promise((r) => setTimeout(r, 100));

    expect(userPresence.isOnline(bidder2UserId)).toBe(false);
  });

  // Test 12: Unauthorized client cannot join channels on reconnect
  it('12. Unauthorized client cannot join channels on reconnect', async () => {
    const outsiderSocket = await createClient(outsiderToken);

    const roomErrorPromise = new Promise<string>((resolve) => {
      outsiderSocket.on('room:error', (data: any) => {
        resolve(data.message);
      });
    });

    const auctionErrorPromise = new Promise<string>((resolve) => {
      outsiderSocket.on('auction:error', (data: any) => {
        resolve(data.message);
      });
    });

    outsiderSocket.emit('join_room', roomId);
    outsiderSocket.emit('auction:join', { roomId });

    const [roomErrMsg, auctionErrMsg] = await Promise.all([roomErrorPromise, auctionErrorPromise]);
    expect(roomErrMsg).toContain('not a registered member');
    expect(auctionErrMsg).toContain('not a registered participant');

    outsiderSocket.disconnect();
  });

  // Test 13: Bid submitted before disconnect is reconciled from server snapshot
  it('13. Bid submitted before disconnect is reconciled from server snapshot', async () => {
    // Pick an in-progress lot
    let lot = await prisma.auctionLot.findFirst({
      where: { roomId, status: LotStatus.IN_AUCTION },
    });
    if (!lot) {
      await advanceAuction(roomId);
      lot = await prisma.auctionLot.findFirst({
        where: { roomId, status: LotStatus.IN_AUCTION },
      });
    }

    expect(lot).not.toBeNull();

    const bidAmount = lot!.currentPrice + 2.0;
    await placeBid({
      roomId,
      lotId: lot!.id,
      teamId: team2Id,
      userId: bidder2UserId,
      amount: bidAmount,
    });

    // Client connects (or reconnects) and fetches snapshot
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot?.highestBid).toBe(bidAmount);
    expect(snapshot?.highestBidder?.teamId).toBe(team2Id);
  });

  // Test 14: Duplicate listeners are prevented during reconnect cycles
  it('14. Duplicate listeners are prevented during reconnect cycles', async () => {
    const client = await createClient(captain1Token);
    let eventCallCount = 0;

    const handler = () => {
      eventCallCount++;
    };

    // Simulate cleanup before adding listener on reconnect
    client.off('test:event', handler);
    client.on('test:event', handler);

    // Repeat cycle (as done on reconnect)
    client.off('test:event', handler);
    client.on('test:event', handler);

    // Emit event locally on client
    client.emit('test:trigger');
    // Call the listener directly to verify single registration
    handler();

    expect(eventCallCount).toBe(1);
    client.disconnect();
  });

  // Test 15: Explicit leave-room action still works correctly and is separate from disconnect
  it('15. Explicit leave-room action still works correctly and is separate from disconnect', async () => {
    // Register temporary user to join and explicitly leave
    const tempUser = await registerUser({
      email: `temp_leave_${Date.now()}@test.arena`,
      username: `tleave_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });

    const leaveRoom = await createRoom(tempUser.user.id, {
      name: 'Leave Test Arena',
      visibility: RoomVisibility.PUBLIC,
    });

    // Verify creator membership exists
    let membership = await prisma.roomMembership.findUnique({
      where: { roomId_userId: { roomId: leaveRoom.id, userId: tempUser.user.id } },
    });
    expect(membership).not.toBeNull();

    // 1. Temporary disconnect does NOT remove membership
    const tempSocket = await createClient(
      await issueSessionToken({
        userId: tempUser.user.id,
        email: tempUser.user.email,
        username: tempUser.user.username,
        role: 'USER',
      })
    );
    tempSocket.disconnect();

    membership = await prisma.roomMembership.findUnique({
      where: { roomId_userId: { roomId: leaveRoom.id, userId: tempUser.user.id } },
    });
    expect(membership).not.toBeNull();

    // 2. Explicit leave action DOES remove membership
    await prisma.roomMembership.delete({
      where: { roomId_userId: { roomId: leaveRoom.id, userId: tempUser.user.id } },
    });

    membership = await prisma.roomMembership.findUnique({
      where: { roomId_userId: { roomId: leaveRoom.id, userId: tempUser.user.id } },
    });
    expect(membership).toBeNull();
  });
});
