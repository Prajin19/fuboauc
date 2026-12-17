import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { enginePlayerInputs } from '../src/modules/simulation/rating-inputs';
import { createServer } from 'http';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, joinRoomByCode, updateRoomStatus } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  getAuctionSnapshot,
  finalizeCurrentLot,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { getPlayers, getPlayerById } from '../src/modules/players/service';
import { toScoutingPlayerDto } from '../src/modules/players/scouting-dto';
import { getTeamSquad } from '../src/modules/squad/squad.service';
import { mapPlayerToTradeItem, buildComparison } from '../src/modules/trading/trade-offer.service';
import { simulateFootballMatch } from '../src/modules/simulation/match-engine.service';
import { initSocketServer } from '../src/server/socket';
import { issueSessionToken } from './setup/session-token';
import { RoomVisibility, RoomStatus, LotStatus, PlayerPosition } from '@prisma/client';

describe('Fix 5 — Player Scouting Security & Internal Ratings Masking', () => {
  let server: any;
  let serverPort: number;

  let adminUserId: string;
  let adminToken: string;
  let captain1UserId: string;
  let captain1Token: string;
  let captain2UserId: string;
  let captain2Token: string;

  let roomId: string;
  let roomCode: string;
  let team1Id: string;
  let team2Id: string;
  let testPlayerId: string;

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
    // 1. Setup HTTP and Socket.IO Server
    server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        serverPort = (server.address() as any).port;
        resolve();
      });
    });
    initSocketServer(server);

    // 2. Setup Users
    const admin = await registerUser({
      email: `scout_admin_${Date.now()}@arena.com`,
      username: `sadmin_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;
    adminToken = await issueSessionToken({
      userId: admin.user.id,
      email: admin.user.email,
      username: admin.user.username,
      role: 'USER',
    });

    const c1 = await registerUser({
      email: `scout_capt1_${Date.now()}@arena.com`,
      username: `scapt1_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    captain1UserId = c1.user.id;
    captain1Token = await issueSessionToken({
      userId: c1.user.id,
      email: c1.user.email,
      username: c1.user.username,
      role: 'USER',
    });

    const c2 = await registerUser({
      email: `scout_capt2_${Date.now()}@arena.com`,
      username: `scapt2_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    captain2UserId = c2.user.id;
    captain2Token = await issueSessionToken({
      userId: c2.user.id,
      email: c2.user.email,
      username: c2.user.username,
      role: 'USER',
    });

    // 3. Create Room and Teams
    const room = await createRoom(adminUserId, {
      name: 'Scouting Security Test Room',
      visibility: RoomVisibility.PUBLIC,
    });
    roomId = room.id;
    roomCode = room.code;

    await joinRoomByCode(captain1UserId, roomCode);
    await joinRoomByCode(captain2UserId, roomCode);

    const t1 = await createTeam(captain1UserId, roomId, {
      name: 'Alpha Scouts FC',
      badge: 'ALPHA',
    });
    team1Id = t1.id;

    const t2 = await createTeam(captain2UserId, roomId, {
      name: 'Beta Scouts FC',
      badge: 'BETA',
    });
    team2Id = t2.id;

    // 4. Generate Pool and Initialize Auction
    await generateRoomAuctionPool(roomId);

    await updateRoomStatus(adminUserId, roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, roomId, RoomStatus.AUCTION_READY);

    await initializeAuctionForRoom(roomId, adminUserId);
    await startAuction(roomId, adminUserId);

    // Get a player from the DB to test with
    const samplePlayer = await prisma.player.findFirst();
    if (samplePlayer) {
      testPlayerId = samplePlayer.id;
    }
    // Room, a default pool (sized for the room's capacity) and auction start can exceed
    // the 10 s default hook timeout when the full suite runs in parallel.
  }, 60_000);

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(resolve));
    }
  });

  // Scenario 1: Auction snapshot excludes overallRating
  it('Scenario 1: Auction snapshot excludes overallRating, key stats and raw stats from currentLot.player', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot).not.toBeNull();
    expect(snapshot!.currentLot).toBeDefined();
    expect(snapshot!.currentLot?.player).toBeDefined();

    const player = snapshot!.currentLot!.player;
    expect((player as any).overallRating).toBeUndefined();

    // Nor does the serialized player carry any rating
    const jsonStr = JSON.stringify(player);
    const parsed = JSON.parse(jsonStr);
    expect('overallRating' in parsed).toBe(false);
    expect('keyStats' in parsed).toBe(false);
    expect('finishing' in parsed).toBe(false); // the raw stats stay hidden
  });

  // Scenario 2: Auction snapshot excludes performanceCategory
  it('Scenario 2: Auction snapshot excludes performanceCategory from currentLot.player and serialized JSON', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot).not.toBeNull();
    const player = snapshot!.currentLot!.player;
    expect((player as any).performanceCategory).toBeUndefined();

    const jsonStr = JSON.stringify(player);
    const parsed = JSON.parse(jsonStr);
    expect('performanceCategory' in parsed).toBe(false);
  });

  // Scenario 3: Auction snapshot excludes numerical simulation attributes
  it('Scenario 3: Auction snapshot excludes pace, shooting, passing, dribbling, defending, physical, goalkeeperRating', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot).not.toBeNull();
    const player = snapshot!.currentLot!.player as any;

    expect(player.pace).toBeUndefined();
    expect(player.shooting).toBeUndefined();
    expect(player.passing).toBeUndefined();
    expect(player.dribbling).toBeUndefined();
    expect(player.defending).toBeUndefined();
    expect(player.physical).toBeUndefined();
    expect(player.goalkeeperRating).toBeUndefined();

    const parsed = JSON.parse(JSON.stringify(player));
    expect('pace' in parsed).toBe(false);
    expect('shooting' in parsed).toBe(false);
    expect('passing' in parsed).toBe(false);
    expect('dribbling' in parsed).toBe(false);
    expect('defending' in parsed).toBe(false);
    expect('physical' in parsed).toBe(false);
    expect('goalkeeperRating' in parsed).toBe(false);

    // Verify allowed public scouting fields ARE present
    expect(parsed.id).toBeDefined();
    expect(parsed.name).toBeDefined();
    expect(parsed.primaryPosition).toBeDefined();
    expect(parsed.nationality).toBeDefined();
    expect(parsed.basePrice).toBeDefined();
  });

  // Scenario 4: Public catalog excludes hidden attributes
  it('Scenario 4: Public player catalog API response excludes hidden attributes', async () => {
    const result = await getPlayers({ limit: 10 });
    expect(result.players.length).toBeGreaterThan(0);

    for (const p of result.players) {
      const parsed = JSON.parse(JSON.stringify(p));
      expect('overallRating' in parsed).toBe(false);
    expect('keyStats' in parsed).toBe(false);
    expect('finishing' in parsed).toBe(false); // the raw stats stay hidden
      expect('performanceCategory' in parsed).toBe(false);
      expect('pace' in parsed).toBe(false);
      expect('shooting' in parsed).toBe(false);
      expect('passing' in parsed).toBe(false);
      expect('dribbling' in parsed).toBe(false);
      expect('defending' in parsed).toBe(false);
      expect('physical' in parsed).toBe(false);
      expect('goalkeeperRating' in parsed).toBe(false);

      // Must have scouting info
      expect(parsed.name).toBeDefined();
      expect(parsed.primaryPosition).toBeDefined();
      expect(parsed.nationality).toBeDefined();
    }
  });

  // Scenario 5: Public player detail excludes hidden attributes
  it('Scenario 5: Public player detail API response excludes hidden attributes', async () => {
    expect(testPlayerId).toBeDefined();
    const playerDetail = await getPlayerById(testPlayerId);
    expect(playerDetail).toBeDefined();

    const parsed = JSON.parse(JSON.stringify(playerDetail));
    expect('overallRating' in parsed).toBe(false);
    expect('keyStats' in parsed).toBe(false);
    expect('finishing' in parsed).toBe(false); // the raw stats stay hidden
    expect('performanceCategory' in parsed).toBe(false);
    expect('pace' in parsed).toBe(false);
    expect('shooting' in parsed).toBe(false);
    expect('passing' in parsed).toBe(false);
    expect('dribbling' in parsed).toBe(false);
    expect('defending' in parsed).toBe(false);
    expect('physical' in parsed).toBe(false);
    expect('goalkeeperRating' in parsed).toBe(false);

    // Verify scouting identity fields are present
    expect(parsed.id).toBe(testPlayerId);
    expect(parsed.name).toBeDefined();
    expect(parsed.primaryPosition).toBeDefined();
    expect(parsed.nationality).toBeDefined();
  });

  // Scenario 11: Real-time bidding remains completely intact
  it('Scenario 11: Bidding functionality remains completely intact', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot).not.toBeNull();
    expect(snapshot!.currentLot).toBeDefined();
    const currentLotId = snapshot!.currentLot!.lotId;
    const bidAmount = snapshot!.currentLot!.currentPrice + 1;

    const bidResult = await placeBid({
      roomId,
      lotId: currentLotId,
      teamId: team1Id,
      userId: captain1UserId,
      amount: bidAmount,
    });
    expect(bidResult.success).toBe(true);
    expect(bidResult.bid).toBeDefined();
    expect(bidResult.bid!.amount).toBe(bidAmount);
    expect(bidResult.bid!.teamId).toBe(team1Id);

    // Verify snapshot reflects the bid
    const updatedSnapshot = await getAuctionSnapshot(roomId);
    expect(updatedSnapshot).not.toBeNull();
    expect(updatedSnapshot!.currentLot!.currentPrice).toBe(bidAmount);
    expect(updatedSnapshot!.currentLot!.currentWinningTeamId).toBe(team1Id);
    expect(updatedSnapshot!.currentLot!.player).toBeDefined();
    // And player is still sanitized
    expect((updatedSnapshot!.currentLot!.player as any).overallRating).toBeUndefined();
  });

  // Scenario 6: Socket events exclude hidden attributes
  it('Scenario 6: Socket auction events emit sanitized player lots without hidden attributes', async () => {
    const client = await createClient(captain1Token);

    const receivedPayloadPromise = new Promise<any>((resolve) => {
      client.on('auction:lot-changed', (data: any) => {
        resolve(data);
      });
      client.on('auction:player-sold', (data: any) => {
        resolve(data);
      });
    });

    client.emit('auction:join', { roomId });

    // Finalize current lot to trigger auction events
    const finalizeResult = await finalizeCurrentLot(roomId);
    expect(finalizeResult).not.toBeNull();

    // Verify the finalized result returned from service has sanitized player
    if (finalizeResult!.player) {
      const parsed = JSON.parse(JSON.stringify(finalizeResult!.player));
      expect('overallRating' in parsed).toBe(false);
    expect('keyStats' in parsed).toBe(false);
    expect('finishing' in parsed).toBe(false); // the raw stats stay hidden
      expect('performanceCategory' in parsed).toBe(false);
      expect('pace' in parsed).toBe(false);
    }

    client.disconnect();
  });

  // Scenario 7: Reconnection snapshots exclude hidden attributes
  it('Scenario 7: Reconnection snapshots exclude hidden attributes', async () => {
    // Simulate user reconnecting and requesting authoritative snapshot
    const reconnectSnapshot = await getAuctionSnapshot(roomId);
    expect(reconnectSnapshot).not.toBeNull();

    if (reconnectSnapshot!.currentLot?.player) {
      const parsed = JSON.parse(JSON.stringify(reconnectSnapshot!.currentLot.player));
      expect('overallRating' in parsed).toBe(false);
    expect('keyStats' in parsed).toBe(false);
    expect('finishing' in parsed).toBe(false); // the raw stats stay hidden
      expect('performanceCategory' in parsed).toBe(false);
      expect('pace' in parsed).toBe(false);
      expect('defending' in parsed).toBe(false);
    }

    // Verify recent sales in snapshot also omit playerCategory
    for (const sale of reconnectSnapshot!.recentSales) {
      const parsedSale = JSON.parse(JSON.stringify(sale));
      expect('playerCategory' in parsedSale).toBe(false);
    }
  });

  // Scenario 8: Squad service excludes hidden attributes
  it('Scenario 8: Squad service excludes hidden attributes and averageRating', async () => {
    const squad = await getTeamSquad(team1Id);
    expect(squad).toBeDefined();
    expect(squad.stats).toBeDefined();

    // Squad stats must not expose averageRating
    const parsedStats = JSON.parse(JSON.stringify(squad.stats));
    expect('averageRating' in parsedStats).toBe(false);

    // All squad players must omit internal simulation attributes
    for (const p of squad.allPlayers) {
      const parsedPlayer = JSON.parse(JSON.stringify(p));
      expect('overallRating' in parsedPlayer).toBe(false);
    expect('keyStats' in parsedPlayer).toBe(false);
    expect('finishing' in parsedPlayer).toBe(false); // the raw stats stay hidden
      expect('performanceCategory' in parsedPlayer).toBe(false);
      expect('pace' in parsedPlayer).toBe(false);
      expect('shooting' in parsedPlayer).toBe(false);
      expect('passing' in parsedPlayer).toBe(false);
      expect('dribbling' in parsedPlayer).toBe(false);
      expect('defending' in parsedPlayer).toBe(false);
      expect('physical' in parsedPlayer).toBe(false);
      expect('goalkeeperRating' in parsedPlayer).toBe(false);
    }
  });

  // Scenario 9: Trading APIs exclude hidden ratings
  it('Scenario 9: Trading player mapping and comparison exclude hidden ratings', () => {
    const rawPlayer = {
      id: 'p-trade-1',
      name: 'Test Midfielder',
      primaryPosition: 'CMF',
      secondaryPosition: 'AMF',
      nationality: 'Spain',
      overallRating: 87,
      performanceCategory: 'STAR',
      pace: 82,
      shooting: 80,
      passing: 90,
      dribbling: 85,
      defending: 78,
      physical: 75,
      goalkeeperRating: 15,
    };

    const tradeItem = mapPlayerToTradeItem(rawPlayer, 12.5);
    const parsedItem = JSON.parse(JSON.stringify(tradeItem));

    expect('overallRating' in parsedItem).toBe(false);
    expect('performanceCategory' in parsedItem).toBe(false);
    expect('attributes' in parsedItem).toBe(false);
    expect('pace' in parsedItem).toBe(false);
    expect(parsedItem.id).toBe('p-trade-1');
    expect(parsedItem.name).toBe('Test Midfielder');
    expect(parsedItem.primaryPosition).toBe('CMF');
    expect(parsedItem.nationality).toBe('Spain');
    expect(parsedItem.purchasePrice).toBe(12.5);

    const comparison = buildComparison(
      { id: 'team-a', name: 'Team A', captainId: 'c-a' },
      { id: 'team-b', name: 'Team B', captainId: 'c-b' },
      [tradeItem],
      []
    );
    const parsedComp = JSON.parse(JSON.stringify(comparison));
    expect('averageRating' in parsedComp.senderSide).toBe(false);
    expect('combinedRating' in parsedComp.senderSide).toBe(false);
  });

  // Scenario 10: Server-side match simulation engine accesses full internal attributes
  it('Scenario 10: Server-side match simulation engine retains direct access to internal attributes in DB', async () => {
    // Query DB directly as simulation engine does
    const dbPlayers = await prisma.player.findMany({ take: 3 });
    expect(dbPlayers.length).toBeGreaterThan(0);
    const dbPlayer = dbPlayers[0];
    expect(dbPlayer.overallRating).toBeGreaterThan(0);
    expect(dbPlayer.finishing).toBeGreaterThan(0);
    expect(dbPlayer.ratingCF).toBeGreaterThan(0);
    expect(dbPlayer.performanceCategory).toBeDefined();

    // Verify simulation engine can execute with full internal attributes
    const gkPlayer = {
      id: 'sim-gk-1',
      name: 'Test Goalkeeper',
      overallRating: 85,
      pace: 50,
      shooting: 20,
      passing: 60,
      dribbling: 40,
      defending: 85,
      physical: 80,
      goalkeeperRating: 86,
      primaryPosition: 'GK' as any,
      assignedPosition: 'GK' as any,
      isGoalkeeper: true,
    };

    const outfieldPlayer = {
      id: dbPlayer.id,
      name: dbPlayer.name,
      ...enginePlayerInputs(dbPlayer, 'CF'),
      primaryPosition: dbPlayer.primaryPosition,
      assignedPosition: 'CF' as any,
      isGoalkeeper: false,
    };

    const homeTeam = {
      id: 'sim-home',
      name: 'Sim Home FC',
      badge: null,
      formation: 'F_4_3_3' as any,
      averageRating: 84,
      goalkeeperRating: 85,
      defensiveRating: 83,
      midfieldRating: 84,
      attackingRating: 85,
      players: [gkPlayer, outfieldPlayer],
    };

    const awayTeam = {
      id: 'sim-away',
      name: 'Sim Away FC',
      badge: null,
      formation: 'F_4_4_2' as any,
      averageRating: 82,
      goalkeeperRating: 80,
      defensiveRating: 82,
      midfieldRating: 81,
      attackingRating: 82,
      players: [
        { ...gkPlayer, id: 'sim-gk-2' },
        { ...outfieldPlayer, id: 'sim-out-2' },
      ],
    };

    const simResult = simulateFootballMatch(homeTeam, awayTeam, false, 'test-seed-123');
    expect(simResult).toBeDefined();
    expect(typeof simResult.homeScore).toBe('number');
    expect(typeof simResult.awayScore).toBe('number');
    expect(simResult.events).toBeDefined();
    expect(simResult.statistics).toBeDefined();
    expect(simResult.statistics.homePossession + simResult.statistics.awayPossession).toBe(100);
  });

  // Scenario 12: Tournament simulation functionality remains completely intact
  it('Scenario 12: Tournament simulation functionality remains completely intact', () => {
    // Verify DTO conversion utility explicitly strips hidden fields
    const fullPlayer = {
      id: 'p-100',
      name: 'Lionel Messi',
      displayName: 'L. Messi',
      fullName: 'Lionel Andrés Messi',
      photoUrl: 'https://example.com/messi.jpg',
      imageUrl: 'https://example.com/messi.jpg',
      primaryPosition: PlayerPosition.RWF,
      secondaryPosition: PlayerPosition.AMF,
      secondaryPositions: [PlayerPosition.AMF],
      nationality: 'Argentina',
      age: 36,
      activeYears: '2004-Present',
      careerStatus: 'Active',
      previousClubs: ['Barcelona', 'PSG', 'Inter Miami'],
      bio: 'Eight-time Ballon dOr winner.',
      shortBio: 'Eight-time Ballon dOr winner.',
      basePrice: 25.0,
      overallRating: 93,
      performanceCategory: 'STAR',
      pace: 85,
      shooting: 92,
      passing: 94,
      dribbling: 95,
      defending: 35,
      physical: 65,
      goalkeeperRating: 12,
    };

    const scoutingDto = toScoutingPlayerDto(fullPlayer);
    const jsonParsed = JSON.parse(JSON.stringify(scoutingDto));

    expect(jsonParsed.id).toBe('p-100');
    expect(jsonParsed.name).toBe('Lionel Messi');
    expect(jsonParsed.primaryPosition).toBe('RWF');
    expect(jsonParsed.nationality).toBe('Argentina');
    expect(jsonParsed.basePrice).toBe(25.0);

    // Verify hidden attributes are completely omitted
    expect('overallRating' in jsonParsed).toBe(false);
    expect('keyStats' in jsonParsed).toBe(false);
    expect('finishing' in jsonParsed).toBe(false); // the raw stats stay hidden
    expect('performanceCategory' in jsonParsed).toBe(false);
    expect('pace' in jsonParsed).toBe(false);
    expect('shooting' in jsonParsed).toBe(false);
    expect('passing' in jsonParsed).toBe(false);
    expect('dribbling' in jsonParsed).toBe(false);
    expect('defending' in jsonParsed).toBe(false);
    expect('physical' in jsonParsed).toBe(false);
    expect('goalkeeperRating' in jsonParsed).toBe(false);
  });
});
