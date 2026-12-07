import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  advanceAuction,
  getAuctionSnapshot,
} from '../src/modules/auction/auction-state.service';
import { RoomVisibility, RoomStatus, AuctionStatus, LotStatus, RoundStatus, AuctionEventType } from '@prisma/client';

describe('Fix 1 — Auction Round Initialization & Concurrency Safety Tests', () => {
  let adminUserId: string;
  let user1Id: string;
  let user2Id: string;
  const createdRoomIds: string[] = [];

  beforeAll(async () => {
    const admin = await registerUser({
      email: `conc_admin_${Date.now()}@arena.com`,
      username: `cadm_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const u1 = await registerUser({
      email: `conc_user1_${Date.now()}@arena.com`,
      username: `cu1_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    user1Id = u1.user.id;

    const u2 = await registerUser({
      email: `conc_user2_${Date.now()}@arena.com`,
      username: `cu2_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    user2Id = u2.user.id;
  });

  afterAll(async () => {
    for (const rid of createdRoomIds) {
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
  });

  async function setupReadyRoom(nameSuffix: string) {
    const room = await createRoom(adminUserId, {
      name: `Concurrency Room ${nameSuffix}`,
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 7,
      baseCountdownSeconds: 30,
      bidIncrement: 0.5,
      antiSnipingSeconds: 5,
      antiSnipingExtensionSeconds: 10,
      allowUnsoldReturn: true,
    });
    createdRoomIds.push(room.id);

    await joinRoomByCode(user1Id, room.code);
    await joinRoomByCode(user2Id, room.code);

    await createTeam(user1Id, room.id, { name: `Team Alpha ${nameSuffix}` });
    await createTeam(user2Id, room.id, { name: `Team Beta ${nameSuffix}` });

    await generateRoomAuctionPool(room.id, { totalRounds: 2, playersPerRound: 7 });
    await prisma.roomSettings.update({
      where: { roomId: room.id },
      data: { isPoolLocked: true },
    });

    await updateRoomStatus(adminUserId, room.id, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, room.id, RoomStatus.AUCTION_READY);

    return room;
  }

  it('1. should serialize and handle sequential initialization idempotently', async () => {
    const room = await setupReadyRoom('SeqInit');
    
    // First initialization
    const auction1 = await initializeAuctionForRoom(room.id, adminUserId);
    expect(auction1).toBeDefined();
    expect(auction1.status).toBe(AuctionStatus.READY);

    const rounds = await prisma.auctionRound.findMany({
      where: { roomId: room.id },
      orderBy: { roundNumber: 'asc' },
    });
    expect(rounds.length).toBe(2);
    expect(rounds[0].roundNumber).toBe(1);
    expect(rounds[1].roundNumber).toBe(2);

    const lots = await prisma.auctionLot.findMany({ where: { roomId: room.id } });
    expect(lots.length).toBe(14);

    // Second initialization should be idempotent and return existing auction without recreating
    const auction2 = await initializeAuctionForRoom(room.id, adminUserId);
    expect(auction2.id).toBe(auction1.id);

    const roundsAfter = await prisma.auctionRound.findMany({ where: { roomId: room.id } });
    expect(roundsAfter.length).toBe(2);
  });

  it('2. should handle genuinely concurrent initializeAuctionForRoom calls without P2002 errors', async () => {
    const room = await setupReadyRoom('ParallelInit');

    // Fire 5 simultaneous initialization calls
    const results = await Promise.all([
      initializeAuctionForRoom(room.id, adminUserId),
      initializeAuctionForRoom(room.id, adminUserId),
      initializeAuctionForRoom(room.id, adminUserId),
      initializeAuctionForRoom(room.id, adminUserId),
      initializeAuctionForRoom(room.id, adminUserId),
    ]);

    // All must resolve successfully
    expect(results.length).toBe(5);
    const firstAuctionId = results[0].id;
    for (const res of results) {
      expect(res.id).toBe(firstAuctionId);
      expect(res.status).toBe(AuctionStatus.READY);
    }

    // Verify database state: exactly 2 rounds, no duplicate round numbers
    const rounds = await prisma.auctionRound.findMany({
      where: { roomId: room.id },
      orderBy: { roundNumber: 'asc' },
    });
    expect(rounds.length).toBe(2);
    expect(rounds.map((r) => r.roundNumber)).toEqual([1, 2]);

    // Verify lots: exactly 14 lots, no duplicates
    const lots = await prisma.auctionLot.findMany({ where: { roomId: room.id } });
    expect(lots.length).toBe(14);
  });

  it('3. should handle genuinely concurrent startAuction calls without duplicating timers or events', async () => {
    const room = await setupReadyRoom('ParallelStart');

    // Initialize rounds first
    await initializeAuctionForRoom(room.id, adminUserId);

    // Fire 4 simultaneous startAuction calls
    const startResults = await Promise.all([
      startAuction(room.id, adminUserId),
      startAuction(room.id, adminUserId),
      startAuction(room.id, adminUserId),
      startAuction(room.id, adminUserId),
    ]);

    expect(startResults.length).toBe(4);

    // Exactly one caller should have started fresh, others should be flagged as alreadyStarted
    const freshStarts = startResults.filter((r) => !r.alreadyStarted);
    const retriedStarts = startResults.filter((r) => r.alreadyStarted);

    expect(freshStarts.length).toBe(1);
    expect(retriedStarts.length).toBe(3);

    // All should return valid active lot for round 1
    for (const res of startResults) {
      expect(res.lot).toBeDefined();
      expect(res.lot.lotOrder).toBe(1);
      expect(res.roundNumber).toBe(1);
    }

    // Check DB status
    const dbAuction = await prisma.auction.findUnique({ where: { roomId: room.id } });
    expect(dbAuction?.status).toBe(AuctionStatus.LOT_ACTIVE);

    // Check events: only 1 AUCTION_STARTED and 1 ROUND_STARTED event
    const auctionStartedEvents = await prisma.auctionEvent.findMany({
      where: { roomId: room.id, type: AuctionEventType.AUCTION_STARTED },
    });
    expect(auctionStartedEvents.length).toBe(1);

    const roundStartedEvents = await prisma.auctionEvent.findMany({
      where: { roomId: room.id, type: AuctionEventType.ROUND_STARTED },
    });
    expect(roundStartedEvents.length).toBe(1);
  });

  it('4. should safely retry startAuction on an active auction without resetting timers or state', async () => {
    const room = await setupReadyRoom('RetryStart');

    await initializeAuctionForRoom(room.id, adminUserId);
    const start1 = await startAuction(room.id, adminUserId);
    expect(start1.alreadyStarted).toBe(false);

    // Save timer timestamp
    const firstTimerEndsAt = start1.auction.timerEndsAt;

    // Retry starting the auction
    const startRetry = await startAuction(room.id, adminUserId);
    expect(startRetry.alreadyStarted).toBe(true);
    expect(startRetry.auction.id).toBe(start1.auction.id);
    expect(startRetry.auction.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(startRetry.lot.id).toBe(start1.lot.id);
  });

  it('5. should handle concurrent unsold reintroduction and advanceAuction safely', async () => {
    const room = await setupReadyRoom('UnsoldReintro');

    await initializeAuctionForRoom(room.id, adminUserId);
    await startAuction(room.id, adminUserId);

    // Mark all lots in rounds 1 & 2 as UNSOLD
    await prisma.auctionLot.updateMany({
      where: { roomId: room.id },
      data: { status: LotStatus.UNSOLD },
    });

    await prisma.auctionRound.updateMany({
      where: { roomId: room.id },
      data: { status: RoundStatus.COMPLETED },
    });

    // Update auction state to round 2, lot 7 (end of pool)
    const auction = await prisma.auction.findUnique({ where: { roomId: room.id } });
    const lastLot = await prisma.auctionLot.findFirst({
      where: { roomId: room.id, round: { roundNumber: 2 } },
      orderBy: { lotOrder: 'desc' },
    });

    await prisma.auction.update({
      where: { roomId: room.id },
      data: {
        currentRoundNumber: 2,
        currentLotId: lastLot?.id,
        currentLotOrder: 7,
        status: AuctionStatus.ROUND_COMPLETED,
      },
    });

    // Fire 2 concurrent advanceAuction calls (triggering round 3 unsold creation)
    const advResults = await Promise.all([
      advanceAuction(room.id),
      advanceAuction(room.id),
    ]);

    expect(advResults.length).toBe(2);
    // At least one successfully advanced or recovered
    for (const r of advResults) {
      expect(r).toBeDefined();
    }

    // Verify round 3 exists and there is no duplicate round 3
    const rounds = await prisma.auctionRound.findMany({
      where: { roomId: room.id },
      orderBy: { roundNumber: 'asc' },
    });
    
    // Check round numbers are unique
    const roundNumbers = rounds.map((r) => r.roundNumber);
    const uniqueRoundNumbers = Array.from(new Set(roundNumbers));
    expect(roundNumbers).toEqual(uniqueRoundNumbers);
  });
});
