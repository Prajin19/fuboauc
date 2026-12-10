import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  pauseAuction,
  resumeAuction,
  finalizeCurrentLot,
  advanceAuction,
  getAuctionSnapshot,
} from '../src/modules/auction/auction-state.service';
import {
  placeBid,
  checkPurseAndSquadFeasibility,
  ConcurrencyError,
  BiddingValidationError,
} from '../src/modules/auction/bidding.service';
import { RoomVisibility, RoomStatus, AuctionStatus, LotStatus, PlayerPosition } from '@prisma/client';

describe('Phase 4 — Live Auction Engine and Real-Time Bidding Tests', () => {
  let adminUserId: string;
  let user1Id: string;
  let user2Id: string;
  let user3Id: string;
  let roomId: string;
  let roomCode: string;
  let team1Id: string;
  let team2Id: string;

  beforeAll(async () => {
    // 1. Create Admin and Players
    const admin = await registerUser({
      email: `auction_admin_${Date.now()}@arena.com`,
      username: `admin_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const u1 = await registerUser({
      email: `bidder1_${Date.now()}@arena.com`,
      username: `bidder1_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user1Id = u1.user.id;

    const u2 = await registerUser({
      email: `bidder2_${Date.now()}@arena.com`,
      username: `bidder2_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user2Id = u2.user.id;

    const u3 = await registerUser({
      email: `spectator_${Date.now()}@arena.com`,
      username: `spectator_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user3Id = u3.user.id;

    // 2. Create Room
    const room = await createRoom(adminUserId, {
      name: 'Champions Live Auction',
      visibility: RoomVisibility.PUBLIC,
      // The largest purse a room allows: with $100M, the money kept back for a legal eleven
      // sometimes refused the bids these tests raise on a randomly drawn first player.
      initialPurse: 1000.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 7,
      baseCountdownSeconds: 30,
      bidIncrement: 0.5,
      antiSnipingSeconds: 5,
      antiSnipingExtensionSeconds: 10,
      allowUnsoldReturn: true,
      auctionMode: null,
    });
    roomId = room.id;
    roomCode = room.code;

    // 3. User 1 & 2 join room
    await joinRoomByCode(user1Id, roomCode);
    await joinRoomByCode(user2Id, roomCode);
    await joinRoomByCode(user3Id, roomCode);

    // 4. Form 2 Teams
    const t1 = await createTeam(user1Id, roomId, { name: 'Titan Knights' });
    team1Id = t1.id;

    const t2 = await createTeam(user2Id, roomId, { name: 'Apex Strikers' });
    team2Id = t2.id;

    // 5. Generate and lock player pool
    await generateRoomAuctionPool(roomId, { totalRounds: 2, playersPerRound: 7 });
    await prisma.roomSettings.update({
      where: { roomId },
      data: { isPoolLocked: true },
    });

    // 6. Transition room status to AUCTION_READY
    await updateRoomStatus(adminUserId, roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, roomId, RoomStatus.AUCTION_READY);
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

  it('1. should initialize the auction and populate auction rounds and lots', async () => {
    const auction = await initializeAuctionForRoom(roomId, adminUserId);

    expect(auction).toBeDefined();
    expect(auction.roomId).toBe(roomId);
    expect(auction.status).toBe(AuctionStatus.READY);

    const rounds = await prisma.auctionRound.findMany({ where: { roomId } });
    expect(rounds.length).toBeGreaterThanOrEqual(2);

    const lots = await prisma.auctionLot.findMany({ where: { roomId } });
    expect(lots.length).toBe(14); // 2 rounds x 7 players
  });

  it('2. should reject startAuction if initiated by non-admin', async () => {
    await expect(startAuction(roomId, user1Id)).rejects.toThrow(
      'Only the room administrator can initialize the auction'
    );
  });

  it('3. should successfully start the auction, set Room to AUCTION_ACTIVE, and present Lot 1', async () => {
    const result = await startAuction(roomId, adminUserId);

    expect(result.auction.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(result.auction.currentLotId).toBeDefined();
    expect(result.auction.timerEndsAt).toBeDefined();

    const room = await prisma.room.findUnique({ where: { id: roomId } });
    expect(room?.status).toBe(RoomStatus.AUCTION_ACTIVE);

    const lot1 = await prisma.auctionLot.findUnique({
      where: { id: result.auction.currentLotId! },
    });
    expect(lot1?.status).toBe(LotStatus.IN_AUCTION);
  });

  it('4. should pause and resume auction correctly with timer tracking', async () => {
    const paused = await pauseAuction(roomId, adminUserId);
    expect(paused.status).toBe(AuctionStatus.AUCTION_PAUSED);
    expect(paused.isPaused).toBe(true);
    expect(paused.remainingSeconds).toBeGreaterThan(0);

    // Bidding should be rejected while paused
    const lotId = paused.currentLotId!;
    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team1Id,
        userId: user1Id,
        amount: 20.0,
      })
    ).rejects.toThrow('Auction is currently paused');

    const resumed = await resumeAuction(roomId, adminUserId);
    expect(resumed.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(resumed.isPaused).toBe(false);
    expect(resumed.timerEndsAt).toBeDefined();
  });

  it('5. should reject bids from non-team members', async () => {
    const auction = await prisma.auction.findUnique({ where: { roomId } });
    const lotId = auction!.currentLotId!;

    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team1Id,
        userId: user3Id, // spectator, not member of team1
        amount: 15.0,
      })
    ).rejects.toThrow('You are not a registered member of this team');
  });

  it('6. should reject opening bids below base price and accept valid opening bid', async () => {
    const auction = await prisma.auction.findUnique({ where: { roomId } });
    const lotId = auction!.currentLotId!;
    const lot = await prisma.auctionLot.findUnique({ where: { id: lotId } });

    // Below base price
    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team1Id,
        userId: user1Id,
        amount: lot!.basePrice - 0.5,
      })
    ).rejects.toThrow(/below player base price/i);

    // Valid opening bid
    const validBid = await placeBid({
      roomId,
      lotId,
      teamId: team1Id,
      userId: user1Id,
      amount: lot!.basePrice,
    });

    expect(validBid.success).toBe(true);
    expect(validBid.currentPrice).toBe(lot!.basePrice);
    expect(validBid.currentWinningTeamId).toBe(team1Id);
  });

  it('7. should enforce minimum increment and prevent self-outbidding', async () => {
    const auction = await prisma.auction.findUnique({ where: { roomId } });
    const lotId = auction!.currentLotId!;
    const lot = await prisma.auctionLot.findUnique({ where: { id: lotId } });

    // Self-outbidding check: Team 1 already holds highest bid
    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team1Id,
        userId: user1Id,
        amount: lot!.currentPrice + 1.0,
      })
    ).rejects.toThrow(/already holds the highest bid/i);

    // Insufficient increment from Team 2
    await expect(
      placeBid({
        roomId,
        lotId,
        teamId: team2Id,
        userId: user2Id,
        amount: lot!.currentPrice + 0.1, // needs +0.5
      })
    ).rejects.toThrow(/Minimum next bid is/i);

    // Valid competing bid from Team 2
    const team2Bid = await placeBid({
      roomId,
      lotId,
      teamId: team2Id,
      userId: user2Id,
      amount: lot!.currentPrice + 0.5,
    });

    expect(team2Bid.success).toBe(true);
    expect(team2Bid.currentWinningTeamId).toBe(team2Id);
  });

  it('8. should enforce purse reservation feasibility (preventing underfunded squads)', () => {
    // Team has $20M purse, wants to bid $18M
    // Squad has 2 players, needs 11 min players -> 11 - (2 + 1) = 8 remaining slots
    // 8 slots x $0.5M min reserve = $4.0M required reserve
    // $20M - $18M = $2M remaining < $4M reserve -> Should reject!
    const check = checkPurseAndSquadFeasibility(
      20.0, // team purse
      18.0, // bid amount
      2, // current squad count
      [PlayerPosition.GK, PlayerPosition.CB],
      PlayerPosition.ST,
      11, // min squad size
      15, // max squad size
      0.5 // min cost per slot
    );

    expect(check.valid).toBe(false);
    expect(check.reason).toContain('Insufficient purse reserve');
  });

  it('9. should enforce maximum squad size limit and goalkeeper restrictions', () => {
    // 15 max players, currently has 15
    const squadFullCheck = checkPurseAndSquadFeasibility(
      50.0,
      10.0,
      15,
      [],
      PlayerPosition.ST,
      11,
      15,
      0.5
    );
    expect(squadFullCheck.valid).toBe(false);
    expect(squadFullCheck.reason).toContain('Squad capacity reached');

    // Max 2 goalkeepers (the limit every room uses)
    const gkCheck = checkPurseAndSquadFeasibility(
      50.0,
      5.0,
      5,
      [PlayerPosition.GK, PlayerPosition.GK],
      PlayerPosition.GK,
      11,
      15,
      0.5
    );
    expect(gkCheck.valid).toBe(false);
    expect(gkCheck.reason).toContain('at most 2 Goalkeepers');
  });

  it('10. should trigger anti-sniping extension when bid arrives near deadline', async () => {
    const auction = await prisma.auction.findUnique({ where: { roomId } });
    const lotId = auction!.currentLotId!;
    const lot = await prisma.auctionLot.findUnique({ where: { id: lotId } });

    // Set deadline to 3 seconds from now (threshold is 5s)
    const almostExpiredDeadline = new Date(Date.now() + 3000);
    await prisma.auctionLot.update({
      where: { id: lotId },
      data: { timerEndsAt: almostExpiredDeadline },
    });

    const bidResult = await placeBid({
      roomId,
      lotId,
      teamId: team1Id,
      userId: user1Id,
      amount: lot!.currentPrice + 1.0,
    });

    expect(bidResult.success).toBe(true);
    expect(bidResult.extended).toBe(true);

    // Verify deadline was extended by 10 seconds
    const updatedLot = await prisma.auctionLot.findUnique({ where: { id: lotId } });
    expect(updatedLot!.timerEndsAt!.getTime()).toBeGreaterThan(almostExpiredDeadline.getTime() + 5000);
  });

  it('11. should handle concurrency races safely (two simultaneous bids)', async () => {
    const auction = await prisma.auction.findUnique({ where: { roomId } });
    const lotId = auction!.currentLotId!;
    const lot = await prisma.auctionLot.findUnique({ where: { id: lotId } });

    const currentP = lot!.currentPrice;
    // Both teams try to bid the exact same $amount based on the current price
    const competingAmount = currentP + 0.5;

    // Execute concurrently
    const [result1, result2] = await Promise.allSettled([
      placeBid({
        roomId,
        lotId,
        teamId: team2Id,
        userId: user2Id,
        amount: competingAmount,
      }),
      placeBid({
        roomId,
        lotId,
        teamId: team1Id,
        userId: user1Id,
        amount: competingAmount,
      }),
    ]);

    // Exactly one should succeed, and one should fail (either ConcurrencyError or validation error)
    const fulfilled = [result1, result2].filter((r) => r.status === 'fulfilled');
    const rejected = [result1, result2].filter((r) => r.status === 'rejected');

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    // Verify lot price was updated only once
    const finalLot = await prisma.auctionLot.findUnique({ where: { id: lotId } });
    expect(finalLot!.currentPrice).toBe(competingAmount);
  });

  it('12. should atomically finalize a SOLD lot, deduct purse, and record purchase', async () => {
    const teamBefore = await prisma.team.findUnique({ where: { id: team1Id } });
    const initialPurse = teamBefore!.purse;

    // Finalize current lot
    const finalizeRes = await finalizeCurrentLot(roomId);
    expect(finalizeRes).toBeDefined();
    expect(finalizeRes!.isSold).toBe(true);

    const winningPrice = finalizeRes!.winningPrice!;

    // Verify team purse deducted
    const teamAfter = await prisma.team.findUnique({ where: { id: finalizeRes!.winningTeamId! } });
    expect(teamAfter!.purse).toBeCloseTo(initialPurse - winningPrice, 2);

    // Verify PlayerPurchase record created
    const purchase = await prisma.playerPurchase.findUnique({
      where: {
        roomId_playerId: { roomId, playerId: finalizeRes!.player!.id },
      },
    });
    expect(purchase).toBeDefined();
    expect(purchase!.price).toBe(winningPrice);

    // Verify Squad created
    const squad = await prisma.squad.findUnique({
      where: {
        teamId_playerId: { teamId: finalizeRes!.winningTeamId!, playerId: finalizeRes!.player!.id },
      },
    });
    expect(squad).toBeDefined();

    // Verify Ledger: TeamPurseTransaction
    const ledgerTx = await prisma.teamPurseTransaction.findFirst({
      where: { roomId, referenceId: finalizeRes!.lot!.id },
    });
    expect(ledgerTx).toBeDefined();
    expect(ledgerTx!.amount).toBe(-winningPrice);
  });

  it('13. should advance to next lot and handle unsold players', async () => {
    const adv = await advanceAuction(roomId);
    expect(adv.type).toBe('NEXT_LOT');

    const auction = await prisma.auction.findUnique({ where: { roomId } });
    const lot2Id = auction!.currentLotId!;
    expect(lot2Id).toBeDefined();

    // Finalize with 0 bids -> Should be UNSOLD
    const unsoldRes = await finalizeCurrentLot(roomId);
    expect(unsoldRes!.isSold).toBe(false);

    const lot2 = await prisma.auctionLot.findUnique({ where: { id: lot2Id } });
    expect(lot2!.status).toBe(LotStatus.UNSOLD);

    const roomPlayer = await prisma.roomAuctionPlayer.findUnique({
      where: { roomId_playerId: { roomId, playerId: lot2!.playerId } },
    });
    expect(roomPlayer!.status).toBe('UNSOLD');
  });

  it('14. should generate complete real-time auction snapshot for state recovery', async () => {
    const snapshot = await getAuctionSnapshot(roomId);

    expect(snapshot).toBeDefined();
    expect(snapshot!.roomId).toBe(roomId);
    expect(snapshot!.roomCode).toBe(roomCode);
    expect(snapshot!.roomStatus).toBe(RoomStatus.AUCTION_ACTIVE);
    expect(snapshot!.teams.length).toBe(2);
    expect(snapshot!.settings.squadSize).toBe(15);
    expect(snapshot!.recentSales.length).toBeGreaterThan(0);

    const soldSale = snapshot!.recentSales.find((s) => s.isSold);
    expect(soldSale).toBeDefined();

    const unsoldSale = snapshot!.recentSales.find((s) => !s.isSold);
    expect(unsoldSale).toBeDefined();
  });
});
