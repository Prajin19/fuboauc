import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  finalizeCurrentLot,
  advanceAuction,
  getAuctionSnapshot,
} from '../src/modules/auction/auction-state.service';
import {
  placeBid,
  BiddingValidationError,
  ConcurrencyError,
} from '../src/modules/auction/bidding.service';
import { RoomVisibility, RoomStatus, AuctionStatus, LotStatus } from '@prisma/client';

describe('FIX 12: Correct Opening Bid (+0M) and Globally Disable It After First Bid', () => {
  let adminUserId: string;
  let user1Id: string;
  let user2Id: string;
  let roomId: string;
  let roomCode: string;
  let team1Id: string;
  let team2Id: string;
  const BID_INCREMENT = 1.0;

  beforeAll(async () => {
    // 1. Create Admin and Players
    const admin = await registerUser({
      email: `admin_openbid_${Date.now()}@arena.com`,
      username: `adm_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const u1 = await registerUser({
      email: `bidder1_open_${Date.now()}@arena.com`,
      username: `b1_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    user1Id = u1.user.id;

    const u2 = await registerUser({
      email: `bidder2_open_${Date.now()}@arena.com`,
      username: `b2_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    user2Id = u2.user.id;

    // 2. Create Room with explicit 1.0M bid increment
    const room = await createRoom(adminUserId, {
      name: 'Opening Bid Test Arena',
      visibility: RoomVisibility.PUBLIC,
      // The largest purse allowed: far more than the random 12-player pool can cost (catalog
      // prices top out near $20M), so the legal-eleven reserve (bidding rule 9c) never refuses
      // these bids and only the opening-bid and increment rules decide them.
      initialPurse: 1000.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 5,
      baseCountdownSeconds: 30,
      bidIncrement: BID_INCREMENT,
      antiSnipingSeconds: 5,
      antiSnipingExtensionSeconds: 10,
      allowUnsoldReturn: true,
      auctionMode: null, // Legacy room testing explicit static 1.0M bid increment
    });
    roomId = room.id;
    roomCode = room.code;

    // 3. User 1 & 2 join room
    await joinRoomByCode(user1Id, roomCode);
    await joinRoomByCode(user2Id, roomCode);

    // 4. Form 2 Teams
    const t1 = await createTeam(user1Id, roomId, { name: 'Madrid Galacticos' });
    team1Id = t1.id;

    const t2 = await createTeam(user2Id, roomId, { name: 'Arsenal Gunners' });
    team2Id = t2.id;

    // 5. Generate and lock player pool
    await generateRoomAuctionPool(roomId, { totalRounds: 2, playersPerRound: 5 });
    await prisma.roomSettings.update({
      where: { roomId },
      data: { isPoolLocked: true },
    });

    // 6. Transition room status to AUCTION_READY
    await updateRoomStatus(adminUserId, roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, roomId, RoomStatus.AUCTION_READY);

    // 7. Initialize auction and start Round 1 (Lot 1)
    await initializeAuctionForRoom(roomId, adminUserId);
    await startAuction(roomId, adminUserId);
  });

  afterAll(async () => {
    if (roomId) {
      await prisma.bid.deleteMany({ where: { lot: { roomId } } });
      await prisma.squad.deleteMany({ where: { team: { roomId } } });
      await prisma.playerPurchase.deleteMany({ where: { roomId } });
      await prisma.teamPurseTransaction.deleteMany({ where: { roomId } });
      await prisma.auctionEvent.deleteMany({ where: { roomId } });
      await prisma.auctionLot.deleteMany({ where: { roomId } });
      await prisma.auctionRound.deleteMany({ where: { roomId } });
      await prisma.auction.deleteMany({ where: { roomId } });
      await prisma.roomAuctionPlayer.deleteMany({ where: { roomId } });
      await prisma.teamMember.deleteMany({ where: { team: { roomId } } });
      await prisma.team.deleteMany({ where: { roomId } });
      await prisma.roomMembership.deleteMany({ where: { roomId } });
      await prisma.roomSettings.deleteMany({ where: { roomId } });
      await prisma.room.deleteMany({ where: { id: roomId } });
    }
  });

  it('1. should show no bids placed on initial presentation of Lot 1', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.currentLot).toBeDefined();
    expect(snapshot?.currentLot?.status).toBe(LotStatus.IN_AUCTION);
    expect(snapshot?.highestBid).toBeNull();
    expect(snapshot?.highestBidder).toBeNull();
    expect(snapshot?.recentBids.length).toBe(0);
    expect(snapshot?.currentLot?.currentWinningTeamId).toBeNull();

    // Verify currentPrice equals basePrice initially
    expect(snapshot?.currentLot?.currentPrice).toBe(snapshot?.currentLot?.basePrice);
  });

  it('2. should reject bids below base price on opening bid attempt', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    const lotId = snapshot!.currentLot!.lotId;
    const basePrice = snapshot!.currentLot!.basePrice;

    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team1Id,
        userId: user1Id,
        amount: Number((basePrice - 0.5).toFixed(2)),
      })
    ).rejects.toThrow(/below player base price/i);

    // Verify lot remains untouched with 0 bids
    const bids = await prisma.bid.findMany({ where: { lotId } });
    expect(bids.length).toBe(0);
  });

  it('3. should accept opening bid (+0M) at exact player base price without requiring increment', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    const lotId = snapshot!.currentLot!.lotId;
    const basePrice = snapshot!.currentLot!.basePrice;

    // First bidder places opening bid for exact base price
    const result = await placeBid({
      roomId,
      lotId,
      teamId: team1Id,
      userId: user1Id,
      amount: basePrice,
    });

    expect(result.success).toBe(true);
    expect(result.currentPrice).toBe(basePrice);
    expect(result.currentWinningTeamId).toBe(team1Id);

    // Verify state snapshot reflects the accepted opening bid
    const updatedSnapshot = await getAuctionSnapshot(roomId);
    expect(updatedSnapshot?.highestBid).toBe(basePrice);
    expect(updatedSnapshot?.highestBidder?.teamId).toBe(team1Id);
    expect(updatedSnapshot?.recentBids.length).toBe(1);
    expect(updatedSnapshot?.recentBids[0].amount).toBe(basePrice);
    expect(updatedSnapshot?.currentLot?.currentWinningTeamId).toBe(team1Id);
  });

  it('4. should globally reject any subsequent opening bid (+0M / base price) once first bid is accepted', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    const lotId = snapshot!.currentLot!.lotId;
    const basePrice = snapshot!.currentLot!.basePrice;

    // Team 2 attempts to bid at base price (+0M)
    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team2Id,
        userId: user2Id,
        amount: basePrice,
      })
    ).rejects.toThrow(/An opening bid has already been placed on this player/i);

    // Verify bid count has NOT increased
    const bids = await prisma.bid.findMany({ where: { lotId } });
    expect(bids.length).toBe(1);
  });

  it('5. should reject bids that do not meet minimum increment (currentPrice + minIncrement)', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    const lotId = snapshot!.currentLot!.lotId;
    const currentPrice = snapshot!.currentLot!.currentPrice;

    // Attempt to bid currentPrice + 0.5 when bidIncrement is 1.0
    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team2Id,
        userId: user2Id,
        amount: Number((currentPrice + 0.5).toFixed(2)),
      })
    ).rejects.toThrow(/Minimum next bid is/i);
  });

  it('6. should accept valid subsequent bid meeting currentPrice + minIncrement', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    const lotId = snapshot!.currentLot!.lotId;
    const currentPrice = snapshot!.currentLot!.currentPrice;
    const nextValidBid = Number((currentPrice + BID_INCREMENT).toFixed(2));

    const result = await placeBid({
      roomId,
      lotId,
      teamId: team2Id,
      userId: user2Id,
      amount: nextValidBid,
    });

    expect(result.success).toBe(true);
    expect(result.currentPrice).toBe(nextValidBid);
    expect(result.currentWinningTeamId).toBe(team2Id);

    const updatedSnapshot = await getAuctionSnapshot(roomId);
    expect(updatedSnapshot?.highestBid).toBe(nextValidBid);
    expect(updatedSnapshot?.highestBidder?.teamId).toBe(team2Id);
    expect(updatedSnapshot?.recentBids.length).toBe(2);
  });

  it('7. should handle concurrent opening bids and allow exactly ONE opening bid to succeed', async () => {
    // Finalize Lot 1 and advance to Lot 2 to test concurrent opening bids
    await finalizeCurrentLot(roomId);
    const adv = await advanceAuction(roomId);
    expect(adv.type).toBe('NEXT_LOT');

    const snapshot = await getAuctionSnapshot(roomId);
    const lot2Id = snapshot!.currentLot!.lotId;
    const lot2BasePrice = snapshot!.currentLot!.basePrice;

    // Verify Lot 2 starts unbid
    expect(snapshot?.highestBid).toBeNull();
    expect(snapshot?.recentBids.length).toBe(0);

    // Both Team 1 and Team 2 simultaneously attempt to place the opening bid (+0M)
    const [res1, res2] = await Promise.allSettled([
      placeBid({
        roomId,
        lotId: lot2Id,
        teamId: team1Id,
        userId: user1Id,
        amount: lot2BasePrice,
      }),
      placeBid({
        roomId,
        lotId: lot2Id,
        teamId: team2Id,
        userId: user2Id,
        amount: lot2BasePrice,
      }),
    ]);

    // Exactly one must succeed, and one must be rejected
    const succeeded = [res1, res2].filter((r) => r.status === 'fulfilled');
    const failed = [res1, res2].filter((r) => r.status === 'rejected');

    expect(succeeded.length).toBe(1);
    expect(failed.length).toBe(1);

    // The rejected error must either be concurrency error or opening bid already placed
    const rejectedReason = (failed[0] as PromiseRejectedResult).reason;
    expect(
      rejectedReason instanceof ConcurrencyError ||
      rejectedReason instanceof BiddingValidationError
    ).toBe(true);

    // Verify exactly ONE bid record exists in the database for Lot 2
    const lot2Bids = await prisma.bid.findMany({ where: { lotId: lot2Id } });
    expect(lot2Bids.length).toBe(1);
    expect(lot2Bids[0].amount).toBe(lot2BasePrice);
  });

  it('8. should reset and re-enable +0M opening bid on next lot presentation at the new player base price', async () => {
    // Finalize Lot 2 and advance to Lot 3
    await finalizeCurrentLot(roomId);
    const adv = await advanceAuction(roomId);
    expect(adv.type).toBe('NEXT_LOT');

    const snapshot = await getAuctionSnapshot(roomId);
    const lot3Id = snapshot!.currentLot!.lotId;
    const lot3BasePrice = snapshot!.currentLot!.basePrice;

    // State is fresh: no bids on Lot 3
    expect(snapshot?.highestBid).toBeNull();
    expect(snapshot?.highestBidder).toBeNull();
    expect(snapshot?.recentBids.length).toBe(0);

    // Team 2 places opening bid on Lot 3 at exact base price (+0M)
    const result = await placeBid({
      roomId,
      lotId: lot3Id,
      teamId: team2Id,
      userId: user2Id,
      amount: lot3BasePrice,
    });

    expect(result.success).toBe(true);
    expect(result.currentPrice).toBe(lot3BasePrice);
    expect(result.currentWinningTeamId).toBe(team2Id);

    // Now +0M is disabled again for Lot 3
    await expect(
      placeBid({
        roomId,
        lotId: lot3Id,
        teamId: team1Id,
        userId: user1Id,
        amount: lot3BasePrice,
      })
    ).rejects.toThrow(/An opening bid has already been placed on this player/i);
  });
});
