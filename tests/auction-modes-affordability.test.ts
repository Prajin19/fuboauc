import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomSettings, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import {
  initializeAuctionForRoom,
  startAuction,
  getAuctionSnapshot,
} from '../src/modules/auction/auction-state.service';
import {
  placeBid,
  calculateMaximumAffordableBid,
  getDynamicBidIncrement,
  BiddingValidationError,
} from '../src/modules/auction/bidding.service';
import {
  playerPriceTier,
  PRICE_TIERS,
  MIN_PLAYER_PRICE,
  calculateUnsoldDiscountedPrice,
} from '../src/modules/players/rating-pricing';
import { RoomVisibility, RoomStatus, AuctionMode } from '@prisma/client';

describe('Fix: Two Auction Modes and Dynamic Maximum Affordable Bidding', () => {
  // -------------------------------------------------------------
  // UNIT TESTS: PRICING & SCALING
  // -------------------------------------------------------------
  describe('1. Price Tiers by Overall Rating', () => {
    it('prices a player by his tier: 108-110 top, 105-107, 101-104, 100 and below cheapest', () => {
      for (const overall of [108, 109, 110]) expect(playerPriceTier(overall)).toEqual({ category: 'LEGEND', basePrice: 18 });
      for (const overall of [105, 106, 107]) expect(playerPriceTier(overall)).toEqual({ category: 'STAR', basePrice: 12 });
      for (const overall of [101, 102, 103, 104]) expect(playerPriceTier(overall)).toEqual({ category: 'ESTABLISHED', basePrice: 6.5 });
      for (const overall of [90, 95, 97, 99, 100]) {
        expect(playerPriceTier(overall)).toEqual({ category: 'EMERGING', basePrice: MIN_PLAYER_PRICE });
      }
      expect(MIN_PLAYER_PRICE).toBe(2.5);
    });

    it('one flat price per tier, so a price never tells an exact rating; a higher tier always costs more', () => {
      const pricesByTier = new Map<string, Set<number>>();
      let previous = 0;
      for (let overall = 85; overall <= 115; overall++) {
        const { category, basePrice } = playerPriceTier(overall);
        pricesByTier.set(category, (pricesByTier.get(category) ?? new Set()).add(basePrice));
        expect(basePrice).toBeGreaterThanOrEqual(previous);
        expect(basePrice * 2).toBe(Math.round(basePrice * 2));
        previous = basePrice;
      }
      expect(Array.from(pricesByTier.values(), (prices) => prices.size)).toEqual([1, 1, 1, 1]);
      // The tiers are listed from the top down, each with its own floor.
      expect(PRICE_TIERS.map((t) => t.minOverall)).toEqual([108, 105, 101, 0]);
    });
  });

  // -------------------------------------------------------------
  // UNIT TESTS: DYNAMIC BIDDING INCREMENTS
  // -------------------------------------------------------------
  describe('2. Dynamic Bidding Increments', () => {
    it('returns correct dynamic increments for Rush Auction', () => {
      expect(getDynamicBidIncrement(2.5, 'RUSH')).toBe(0.5); // < $5M
      expect(getDynamicBidIncrement(4.5, 'RUSH')).toBe(0.5); // < $5M
      expect(getDynamicBidIncrement(5.0, 'RUSH')).toBe(1.0); // $5M - $15M
      expect(getDynamicBidIncrement(12.0, 'RUSH')).toBe(1.0); // $5M - $15M
      expect(getDynamicBidIncrement(15.0, 'RUSH')).toBe(1.0); // $5M - $15M
      expect(getDynamicBidIncrement(15.5, 'RUSH')).toBe(2.0); // > $15M
      expect(getDynamicBidIncrement(25.0, 'RUSH')).toBe(2.0); // > $15M
    });

    it('returns correct dynamic increments for Financial Strategy', () => {
      expect(getDynamicBidIncrement(2.5, 'FINANCIAL_STRATEGY')).toBe(0.5); // < $5M
      expect(getDynamicBidIncrement(4.5, 'FINANCIAL_STRATEGY')).toBe(0.5); // < $5M
      expect(getDynamicBidIncrement(5.0, 'FINANCIAL_STRATEGY')).toBe(1.0); // $5M - $15M
      expect(getDynamicBidIncrement(12.0, 'FINANCIAL_STRATEGY')).toBe(1.0); // $5M - $15M
      expect(getDynamicBidIncrement(15.0, 'FINANCIAL_STRATEGY')).toBe(1.0); // $5M - $15M
      expect(getDynamicBidIncrement(15.5, 'FINANCIAL_STRATEGY')).toBe(1.5); // > $15M
      expect(getDynamicBidIncrement(25.0, 'FINANCIAL_STRATEGY')).toBe(1.5); // > $15M
    });

    it('asserts exact boundary prices immediately below, at, and above $5M and $15M for both modes', () => {
      // 1. Immediately below $5M (< $5.0M) -> $0.5M for both modes
      expect(getDynamicBidIncrement(0.50, 'RUSH')).toBe(0.5);
      expect(getDynamicBidIncrement(4.50, 'RUSH')).toBe(0.5);
      expect(getDynamicBidIncrement(4.90, 'RUSH')).toBe(0.5);
      expect(getDynamicBidIncrement(4.99, 'RUSH')).toBe(0.5);

      expect(getDynamicBidIncrement(0.50, 'FINANCIAL_STRATEGY')).toBe(0.5);
      expect(getDynamicBidIncrement(4.50, 'FINANCIAL_STRATEGY')).toBe(0.5);
      expect(getDynamicBidIncrement(4.90, 'FINANCIAL_STRATEGY')).toBe(0.5);
      expect(getDynamicBidIncrement(4.99, 'FINANCIAL_STRATEGY')).toBe(0.5);

      // 2. Exactly at $5M ($5.0M through $15.0M) -> $1.0M for both modes
      expect(getDynamicBidIncrement(5.00, 'RUSH')).toBe(1.0);
      expect(getDynamicBidIncrement(5.00, 'FINANCIAL_STRATEGY')).toBe(1.0);

      // 3. Immediately above $5M ($5.0M through $15.0M) -> $1.0M for both modes
      expect(getDynamicBidIncrement(5.01, 'RUSH')).toBe(1.0);
      expect(getDynamicBidIncrement(5.50, 'RUSH')).toBe(1.0);
      expect(getDynamicBidIncrement(10.00, 'RUSH')).toBe(1.0);

      expect(getDynamicBidIncrement(5.01, 'FINANCIAL_STRATEGY')).toBe(1.0);
      expect(getDynamicBidIncrement(5.50, 'FINANCIAL_STRATEGY')).toBe(1.0);
      expect(getDynamicBidIncrement(10.00, 'FINANCIAL_STRATEGY')).toBe(1.0);

      // 4. Immediately below $15M ($5.0M through $15.0M) -> $1.0M for both modes
      expect(getDynamicBidIncrement(14.50, 'RUSH')).toBe(1.0);
      expect(getDynamicBidIncrement(14.90, 'RUSH')).toBe(1.0);
      expect(getDynamicBidIncrement(14.99, 'RUSH')).toBe(1.0);

      expect(getDynamicBidIncrement(14.50, 'FINANCIAL_STRATEGY')).toBe(1.0);
      expect(getDynamicBidIncrement(14.90, 'FINANCIAL_STRATEGY')).toBe(1.0);
      expect(getDynamicBidIncrement(14.99, 'FINANCIAL_STRATEGY')).toBe(1.0);

      // 5. Exactly at $15M ($5.0M through $15.0M) -> $1.0M for both modes
      expect(getDynamicBidIncrement(15.00, 'RUSH')).toBe(1.0);
      expect(getDynamicBidIncrement(15.00, 'FINANCIAL_STRATEGY')).toBe(1.0);

      // 6. Immediately above $15M (> $15.0M) -> $2.0M for Rush, $1.5M for Financial Strategy
      expect(getDynamicBidIncrement(15.01, 'RUSH')).toBe(2.0);
      expect(getDynamicBidIncrement(15.50, 'RUSH')).toBe(2.0);
      expect(getDynamicBidIncrement(20.00, 'RUSH')).toBe(2.0);
      expect(getDynamicBidIncrement(50.00, 'RUSH')).toBe(2.0);

      expect(getDynamicBidIncrement(15.01, 'FINANCIAL_STRATEGY')).toBe(1.5);
      expect(getDynamicBidIncrement(15.50, 'FINANCIAL_STRATEGY')).toBe(1.5);
      expect(getDynamicBidIncrement(20.00, 'FINANCIAL_STRATEGY')).toBe(1.5);
      expect(getDynamicBidIncrement(50.00, 'FINANCIAL_STRATEGY')).toBe(1.5);
    });

    it('falls back to room bidIncrement for legacy rooms with null mode', () => {
      expect(getDynamicBidIncrement(25.0, null, 0.5)).toBe(0.5);
      expect(getDynamicBidIncrement(25.0, undefined, 1.0)).toBe(1.0);
    });
  });

  // -------------------------------------------------------------
  // UNIT TESTS: PROGRESSIVE UNSOLD DISCOUNTS
  // -------------------------------------------------------------
  describe('3. Progressive Unsold-Player Discounts', () => {
    it('calculates the exact decay schedule from original price snapshot', () => {
      const originalPrice = 10.0;

      // Appearance 1 (return 0): 100% -> $10.0M
      expect(calculateUnsoldDiscountedPrice(originalPrice, 0)).toBe(10.0);

      // Return 1: 80% (10 * 0.8 = 8.0) -> $8.0M
      expect(calculateUnsoldDiscountedPrice(originalPrice, 1)).toBe(8.0);

      // Return 2: 64% (10 * 0.64 = 6.4 -> rounded 6.5) -> $6.5M
      expect(calculateUnsoldDiscountedPrice(originalPrice, 2)).toBe(6.5);

      // Return 3: 51.2% (10 * 0.512 = 5.12 -> rounded 5.0) -> $5.0M
      expect(calculateUnsoldDiscountedPrice(originalPrice, 3)).toBe(5.0);

      // Return 4: (10 * 0.4096 = 4.096 -> rounded 4.0) -> $4.0M
      expect(calculateUnsoldDiscountedPrice(originalPrice, 4)).toBe(4.0);

      // Never drops below $0.5M floor
      expect(calculateUnsoldDiscountedPrice(originalPrice, 25)).toBe(0.5);
    });
  });

  // -------------------------------------------------------------
  // INTEGRATION TESTS: DATABASE, MODES, & AFFORDABILITY
  // -------------------------------------------------------------
  describe('4. Database Room Creation and Mode Persistence', () => {
    let adminId: string;

    beforeAll(async () => {
      const admin = await registerUser({
        email: `adm_mode_${Date.now()}@arena.com`,
        username: `adm_mode_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      adminId = admin.user.id;
    });

    it('creates room with RUSH mode by default and persists in settings', async () => {
      const room = await createRoom(adminId, {
        name: 'Rush Mode Test Room',
        visibility: RoomVisibility.PUBLIC,
      });

      const fetched = await prisma.room.findUnique({
        where: { id: room.id },
        include: { settings: true },
      });

      expect(fetched?.settings?.auctionMode).toBe(AuctionMode.RUSH);
    });

    it('creates room with FINANCIAL_STRATEGY mode explicitly and persists', async () => {
      const room = await createRoom(adminId, {
        name: 'Financial Strategy Test Room',
        visibility: RoomVisibility.PUBLIC,
        auctionMode: AuctionMode.FINANCIAL_STRATEGY,
      });

      const fetched = await prisma.room.findUnique({
        where: { id: room.id },
        include: { settings: true },
      });

      expect(fetched?.settings?.auctionMode).toBe(AuctionMode.FINANCIAL_STRATEGY);
    });
  });

  describe('5. Maximum Affordable Bid Engine & Validation on Active Lot', () => {
    let adminUserId: string;
    let bidderUserId: string;
    let bidder2UserId: string;
    let roomId: string;
    let roomCode: string;
    let teamId: string;
    let team2Id: string;

    beforeAll(async () => {
      const admin = await registerUser({
        email: `adm_afford_${Date.now()}@arena.com`,
        username: `adm_aff_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      adminUserId = admin.user.id;

      const bidder = await registerUser({
        email: `bidder_afford_${Date.now()}@arena.com`,
        username: `b_aff_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      bidderUserId = bidder.user.id;

      const bidder2 = await registerUser({
        email: `bidder2_afford_${Date.now()}@arena.com`,
        username: `b2_aff_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      bidder2UserId = bidder2.user.id;

      // Create room in Financial Strategy mode ($100M purse, 15 squad target)
      const room = await createRoom(adminUserId, {
        name: 'Affordability Test Arena',
        visibility: RoomVisibility.PUBLIC,
        initialPurse: 100.0,
        squadSize: 15,
        minPlayers: 11,
        playersPerRound: 5,
        auctionMode: AuctionMode.FINANCIAL_STRATEGY,
      });
      roomId = room.id;
      roomCode = room.code;

      await joinRoomByCode(bidderUserId, roomCode);
      await joinRoomByCode(bidder2UserId, roomCode);

      const team = await createTeam(bidderUserId, roomId, { name: 'Strategic Squad FC' });
      teamId = team.id;

      const team2 = await createTeam(bidder2UserId, roomId, { name: 'Competitor FC' });
      team2Id = team2.id;

      // Generate pool and initialize auction
      await generateRoomAuctionPool(roomId);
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

    it('protects 15-player squad target in Financial Strategy with Option A post-purchase calculation', async () => {
      // Fetch active lot
      const snapshot = await getAuctionSnapshot(roomId, bidderUserId);
      expect(snapshot?.auctionStatus).toBe('LOT_ACTIVE');
      const activeLot = snapshot?.currentLot;
      expect(activeLot).not.toBeNull();

      // Calculate affordability for active lot
      const afford = await calculateMaximumAffordableBid(
        prisma,
        roomId,
        teamId,
        activeLot?.player.id,
        true // active lot bidding (Option A)
      );

      // Initial state: purchasedCount = 0.
      // After winning active lot: purchasedCount = 1 -> slots remaining = 15 - (0 + 1) = 14.
      expect(afford.purchasedCount).toBe(0);
      expect(afford.reserveSlots).toBe(14);
      expect(afford.requiredReserve).toBeGreaterThan(0);
      expect(afford.maxAffordableBid).toBe(Number((100.0 - afford.requiredReserve).toFixed(2)));

      // Verify that snapshot includes user team affordability
      expect(snapshot?.myAffordability).not.toBeNull();
      expect(snapshot?.myAffordability?.reserveSlots).toBe(14);
      expect(snapshot?.myAffordability?.maxAffordableBid).toBe(afford.maxAffordableBid);
    });

    it('rejects bid that exceeds maximum affordable bid with structured error', async () => {
      const snapshot = await getAuctionSnapshot(roomId, bidderUserId);
      const activeLot = snapshot!.currentLot!;
      const maxBid = snapshot!.myAffordability!.maxAffordableBid;

      const excessiveBid = Number((maxBid + 5.0).toFixed(2));

      await expect(
        placeBid({
          roomId,
          lotId: activeLot.lotId,
          teamId,
          userId: bidderUserId,
          amount: excessiveBid,
        })
      ).rejects.toThrowError(
        `Bid rejected! Your maximum affordable bid is $${maxBid.toFixed(2)}M. You must retain sufficient funds for your remaining squad slots.`
      );
    });

    it('accepts bid at or below maximum affordable bid', async () => {
      const snapshot = await getAuctionSnapshot(roomId, bidderUserId);
      const activeLot = snapshot!.currentLot!;
      const openingBid = activeLot.basePrice;

      // Place opening bid (at base price, which is <= maxAffordableBid)
      const result = await placeBid({
        roomId,
        lotId: activeLot.lotId,
        teamId,
        userId: bidderUserId,
        amount: openingBid,
      });

      expect(result.success).toBe(true);
      expect(result.currentPrice).toBe(openingBid);
      expect(result.currentWinningTeamId).toBe(teamId);
    });
  });

  describe('6. Rush Auction Mode Minimum Reserve & Advisory Warning', () => {
    let adminUserId: string;
    let bidderUserId: string;
    let bidder2UserId: string;
    let roomId: string;
    let roomCode: string;
    let teamId: string;
    let team2Id: string;

    beforeAll(async () => {
      const admin = await registerUser({
        email: `adm_rush_${Date.now()}@arena.com`,
        username: `adm_rush_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      adminUserId = admin.user.id;

      const bidder = await registerUser({
        email: `bidder_rush_${Date.now()}@arena.com`,
        username: `b_rush_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      bidderUserId = bidder.user.id;

      const bidder2 = await registerUser({
        email: `bidder2_rush_${Date.now()}@arena.com`,
        username: `b2_rush_${Date.now().toString().slice(-6)}`,
        password: 'Password123!',
      });
      bidder2UserId = bidder2.user.id;

      // Create room in Rush Auction mode ($100M purse, minPlayers 11, squadSize 15)
      const room = await createRoom(adminUserId, {
        name: 'Rush Mode Test Arena',
        visibility: RoomVisibility.PUBLIC,
        initialPurse: 100.0,
        squadSize: 15,
        minPlayers: 11,
        playersPerRound: 5,
        auctionMode: AuctionMode.RUSH,
      });
      roomId = room.id;
      roomCode = room.code;

      await joinRoomByCode(bidderUserId, roomCode);
      await joinRoomByCode(bidder2UserId, roomCode);

      const team = await createTeam(bidderUserId, roomId, { name: 'Rush Strikers' });
      teamId = team.id;

      const team2 = await createTeam(bidder2UserId, roomId, { name: 'Rush Challengers' });
      team2Id = team2.id;

      await generateRoomAuctionPool(roomId);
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

    it('protects 11-player minimum in Rush Auction with 15-player target advisory', async () => {
      const snapshot = await getAuctionSnapshot(roomId, bidderUserId);
      const activeLot = snapshot!.currentLot!;

      const afford = await calculateMaximumAffordableBid(
        prisma,
        roomId,
        teamId,
        activeLot.player.id,
        true // active lot bidding
      );

      // Initial state: purchasedCount = 0.
      // Rush protectedTarget is minPlayers (11).
      // reserveSlots = 11 - (0 + 1) = 10 slots.
      expect(afford.reserveSlots).toBe(10);
      expect(afford.maxAffordableBid).toBe(Number((100.0 - afford.requiredReserve).toFixed(2)));
    });

    it('accepts an opening bid on any position in Rush Auction', async () => {
      // Rush has no legacy positional limits; the squad-position rules (goalkeeper limit,
      // places kept for missing positions) never block an empty squad's first purchase.
      const snapshot = await getAuctionSnapshot(roomId, bidderUserId);
      const activeLot = snapshot!.currentLot!;

      // Bid should succeed on any position without GK check failures
      const result = await placeBid({
        roomId,
        lotId: activeLot.lotId,
        teamId,
        userId: bidderUserId,
        amount: activeLot.basePrice,
      });

      expect(result.success).toBe(true);
    });
  });
});
