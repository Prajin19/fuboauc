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
  finalizeCurrentLot,
  endAuction,
  getAuctionSnapshot,
  AuctionStateError,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { advanceRoomPhase } from '../src/modules/rooms/room-phase.service';
import {
  RoomVisibility,
  RoomStatus,
  AuctionStatus,
  LotStatus,
  RoundStatus,
  AuctionEventType,
} from '@prisma/client';

describe('Fix 10 — Unsold Players Recurring Round Progression Tests', () => {
  let adminUserId: string;
  let bidder1UserId: string;
  let bidder2UserId: string;
  const createdRoomIds: string[] = [];

  beforeAll(async () => {
    const admin = await registerUser({
      email: `unsold_admin_${Date.now()}@arena.com`,
      username: `uadm_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const b1 = await registerUser({
      email: `unsold_b1_${Date.now()}@arena.com`,
      username: `ub1_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    bidder1UserId = b1.user.id;

    const b2 = await registerUser({
      email: `unsold_b2_${Date.now()}@arena.com`,
      username: `ub2_${Date.now().toString().slice(-6)}`,
      password: 'Password123!',
    });
    bidder2UserId = b2.user.id;
  });

  afterAll(async () => {
    for (const rid of createdRoomIds) {
      await prisma.tradingWindow.deleteMany({ where: { roomId: rid } });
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

  async function setupAuctionRoom(
    suffix: string,
    options: { totalRounds: number; playersPerRound: number; allowUnsoldReturn?: boolean }
  ) {
    const room = await createRoom(adminUserId, {
      name: `Unsold Room ${suffix}`,
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: options.playersPerRound,
      baseCountdownSeconds: 30,
      bidIncrement: 0.5,
      antiSnipingSeconds: 5,
      antiSnipingExtensionSeconds: 10,
      allowUnsoldReturn: options.allowUnsoldReturn ?? true,
    });
    createdRoomIds.push(room.id);

    await joinRoomByCode(bidder1UserId, room.code);
    await joinRoomByCode(bidder2UserId, room.code);

    const team1 = await createTeam(bidder1UserId, room.id, { name: `Lions ${suffix}` });
    const team2 = await createTeam(bidder2UserId, room.id, { name: `Tigers ${suffix}` });

    const roundComposition =
      options.playersPerRound === 1
        ? { goalkeepers: 1, defenders: 0, midfielders: 0, attackers: 0 }
        : options.playersPerRound === 2
        ? { goalkeepers: 1, defenders: 1, midfielders: 0, attackers: 0 }
        : options.playersPerRound === 3
        ? { goalkeepers: 1, defenders: 1, midfielders: 1, attackers: 0 }
        : undefined;

    await generateRoomAuctionPool(room.id, {
      totalRounds: options.totalRounds,
      playersPerRound: options.playersPerRound,
      roundComposition,
    });

    await prisma.roomSettings.update({
      where: { roomId: room.id },
      data: { isPoolLocked: true },
    });

    await updateRoomStatus(adminUserId, room.id, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, room.id, RoomStatus.AUCTION_READY);

    await initializeAuctionForRoom(room.id, adminUserId);

    return { room, team1, team2 };
  }

  it('1. should reintroduce unsold players into the next round instead of ending auction prematurely', async () => {
    // 1 scheduled round with 2 players
    const { room, team1 } = await setupAuctionRoom('Prog1', {
      totalRounds: 1,
      playersPerRound: 2,
    });

    // Start auction -> Round 1, Lot 1
    await startAuction(room.id, adminUserId);

    let snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot).toBeDefined();
    expect(snapshot?.auctionStatus).toBe(AuctionStatus.LOT_ACTIVE);
    expect(snapshot?.currentRoundNumber).toBe(1);
    expect(snapshot?.currentLot?.lotOrder).toBe(1);

    const lot1Id = snapshot!.currentLot!.lotId;

    // Place bid on Lot 1 -> Sold to Team 1
    await placeBid({
      roomId: room.id,
      lotId: lot1Id,
      teamId: team1.id,
      userId: bidder1UserId,
      amount: snapshot!.currentLot!.basePrice,
    });

    const fin1 = await finalizeCurrentLot(room.id);
    expect(fin1).toBeDefined();
    expect(fin1!.isSold).toBe(true);

    // Advance to Lot 2
    const adv1 = await advanceAuction(room.id);
    expect(adv1.type).toBe('NEXT_LOT');
    expect((adv1 as any).roundNumber).toBe(1);

    snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot?.currentLot?.lotOrder).toBe(2);

    // Lot 2 receives 0 bids -> Finalize as UNSOLD
    const fin2 = await finalizeCurrentLot(room.id);
    expect(fin2).toBeDefined();
    expect(fin2!.isSold).toBe(false);

    // Round 1 is now finished. Advance auction:
    // Because Lot 2 was unsold and allowUnsoldReturn is true, advanceAuction must create Round 2 (unsold round)
    const adv2 = await advanceAuction(room.id);
    expect(adv2.type).toBe('UNSOLD_ROUND');
    expect((adv2 as any).roundNumber).toBe(2);

    // Verify Round 2 contains only the unsold player, marked with isReintroduced: true
    snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot?.auctionStatus).toBe(AuctionStatus.LOT_ACTIVE);
    expect(snapshot?.currentRoundNumber).toBe(2);
    expect(snapshot?.currentLot?.isReintroduced).toBe(true);
    expect(snapshot?.currentLot?.player.id).toBe(fin2!.player?.id);
    expect(snapshot?.eligibleUnsoldCount).toBe(1);

    // Verify sold player from Lot 1 is NOT reintroduced
    expect(snapshot?.currentLot?.player.id).not.toBe(fin1!.player?.id);
  });

  it('2. should support recurring unsold rounds across consecutive cycles until player is purchased', async () => {
    // 1 scheduled round with 2 players
    const { room, team1, team2 } = await setupAuctionRoom('Recurring', {
      totalRounds: 1,
      playersPerRound: 2,
    });
    // Re-offers open at $0.5M; another re-offer round follows while the last one sold someone
    // (a re-offer round that sells nothing at the minimum price ends the auction instead).

    await startAuction(room.id, adminUserId);

    // Round 1: both players unsold
    await finalizeCurrentLot(room.id);
    expect((await advanceAuction(room.id)).type).toBe('NEXT_LOT');
    await finalizeCurrentLot(room.id);

    // Advance to Round 2 (first unsold round): both players again, each from $0.5M
    const advR2 = await advanceAuction(room.id);
    expect(advR2.type).toBe('UNSOLD_ROUND');
    expect((advR2 as any).roundNumber).toBe(2);

    let snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot?.currentRoundNumber).toBe(2);
    expect(snapshot?.currentLot?.isReintroduced).toBe(true);
    expect(snapshot?.currentLot?.basePrice).toBe(0.5);
    expect(snapshot?.eligibleUnsoldCount).toBe(2);

    // Round 2: the first player is sold, the second again receives 0 bids -> unsold
    await placeBid({
      roomId: room.id,
      lotId: snapshot!.currentLot!.lotId,
      teamId: team1.id,
      userId: bidder1UserId,
      amount: snapshot!.currentLot!.basePrice,
    });
    expect((await finalizeCurrentLot(room.id))!.isSold).toBe(true);
    expect((await advanceAuction(room.id)).type).toBe('NEXT_LOT');
    await finalizeCurrentLot(room.id);

    // Advance to Round 3 (second recurring unsold round)
    const advR3 = await advanceAuction(room.id);
    expect(advR3.type).toBe('UNSOLD_ROUND');
    expect((advR3 as any).roundNumber).toBe(3);

    snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot?.currentRoundNumber).toBe(3);
    expect(snapshot?.currentLot?.isReintroduced).toBe(true);
    expect(snapshot?.currentLot?.basePrice).toBe(0.5);

    // Round 3: Team 2 places a valid bid!
    await placeBid({
      roomId: room.id,
      lotId: snapshot!.currentLot!.lotId,
      teamId: team2.id,
      userId: bidder2UserId,
      amount: snapshot!.currentLot!.basePrice,
    });

    const finR3 = await finalizeCurrentLot(room.id);
    expect(finR3).toBeDefined();
    expect(finR3!.isSold).toBe(true);

    // Now all players in the pool are sold! Advance should complete the auction
    const advFinal = await advanceAuction(room.id);
    expect(advFinal.type).toBe('AUCTION_COMPLETED');

    snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot?.auctionStatus).toBe(AuctionStatus.AUCTION_COMPLETED);
    expect(snapshot?.eligibleUnsoldCount).toBe(0);
    expect(snapshot?.roomStatus).toBe(RoomStatus.TRADING);
  });

  it('3. should strictly exclude already-purchased players from returning in subsequent unsold rounds', async () => {
    // 1 round with 3 players
    const { room, team1, team2 } = await setupAuctionRoom('Exclusion', {
      totalRounds: 1,
      playersPerRound: 3,
    });

    await startAuction(room.id, adminUserId);

    // Lot 1: Sold to team 1
    let snap = await getAuctionSnapshot(room.id);
    const p1Id = snap!.currentLot!.player.id;
    await placeBid({
      roomId: room.id,
      lotId: snap!.currentLot!.lotId,
      teamId: team1.id,
      userId: bidder1UserId,
      amount: snap!.currentLot!.basePrice,
    });
    await finalizeCurrentLot(room.id);

    // Lot 2: Unsold
    await advanceAuction(room.id);
    snap = await getAuctionSnapshot(room.id);
    const p2Id = snap!.currentLot!.player.id;
    await finalizeCurrentLot(room.id);

    // Lot 3: Sold to team 2
    await advanceAuction(room.id);
    snap = await getAuctionSnapshot(room.id);
    const p3Id = snap!.currentLot!.player.id;
    await placeBid({
      roomId: room.id,
      lotId: snap!.currentLot!.lotId,
      teamId: team2.id,
      userId: bidder2UserId,
      amount: snap!.currentLot!.basePrice,
    });
    await finalizeCurrentLot(room.id);

    // Advance to Round 2 (Unsold Round)
    const adv = await advanceAuction(room.id);
    expect(adv.type).toBe('UNSOLD_ROUND');
    expect((adv as any).roundNumber).toBe(2);

    // Verify lots in Round 2: ONLY player 2 should exist
    const round2Lots = await prisma.auctionLot.findMany({
      where: { roomId: room.id, round: { roundNumber: 2 } },
    });
    expect(round2Lots.length).toBe(1);
    expect(round2Lots[0].playerId).toBe(p2Id);

    // Verify purchased player IDs never appear in Round 2
    const round2PlayerIds = round2Lots.map((l) => l.playerId);
    expect(round2PlayerIds).not.toContain(p1Id);
    expect(round2PlayerIds).not.toContain(p3Id);

    // Verify historical purchases are intact
    const purchases = await prisma.playerPurchase.findMany({ where: { roomId: room.id } });
    expect(purchases.length).toBe(2);
    expect(purchases.map((p) => p.playerId).sort()).toEqual([p1Id, p3Id].sort());
  });

  it('4. should allow administrator to explicitly end auction via endAuction', async () => {
    // 1 round with 2 players
    const { room } = await setupAuctionRoom('AdminEnd', {
      totalRounds: 1,
      playersPerRound: 2,
    });

    await startAuction(room.id, adminUserId);

    // Non-admin attempting to end throws error
    await expect(endAuction(room.id, bidder1UserId)).rejects.toThrow(AuctionStateError);

    // Admin explicitly ends auction
    const res = await endAuction(room.id, adminUserId);
    expect(res).toBeDefined();
    expect(res.auction.status).toBe(AuctionStatus.AUCTION_COMPLETED);

    const snapshot = await getAuctionSnapshot(room.id);
    expect(snapshot?.auctionStatus).toBe(AuctionStatus.AUCTION_COMPLETED);
    expect(snapshot?.roomStatus).toBe(RoomStatus.TRADING);

    // Verify AUCTION_COMPLETED event recorded with endedByAdmin: true
    const completeEvent = await prisma.auctionEvent.findFirst({
      where: { roomId: room.id, type: AuctionEventType.AUCTION_COMPLETED },
    });
    expect(completeEvent).toBeDefined();
    expect((completeEvent?.details as any)?.endedByAdmin).toBe(true);

    // Verify room is now TRADING
    const updatedRoom = await prisma.room.findUnique({ where: { id: room.id } });
    expect(updatedRoom?.status).toBe(RoomStatus.TRADING);
  });

  it('5. trading does not open while the auction runs, and opens by itself once it has ended', async () => {
    const { room } = await setupAuctionRoom('TradingGuard', {
      totalRounds: 1,
      playersPerRound: 1,
    });

    await startAuction(room.id, adminUserId);

    // While the auction is active the room stays in the auction: no trading window.
    const during = await advanceRoomPhase(room.id);
    expect(during.state.phase).toBe('AUCTION');
    expect(await prisma.tradingWindow.findUnique({ where: { roomId: room.id } })).toBeNull();

    // End auction via admin
    await endAuction(room.id, adminUserId);

    // Trading opens on its own.
    const after = await advanceRoomPhase(room.id);
    expect(after.entered).toContain('TRADING');
    const tw = await prisma.tradingWindow.findUniqueOrThrow({ where: { roomId: room.id } });
    expect(tw.status).toBe('OPEN');
  });

  it('6. should serialize concurrent advanceAuction calls without creating duplicate rounds or P2002 errors', async () => {
    const { room } = await setupAuctionRoom('ConcurrentAdvance', {
      totalRounds: 1,
      playersPerRound: 1,
    });

    await startAuction(room.id, adminUserId);

    // Finalize Lot 1 as unsold
    await finalizeCurrentLot(room.id);

    // Fire 5 simultaneous advanceAuction calls
    const results = await Promise.all([
      advanceAuction(room.id),
      advanceAuction(room.id),
      advanceAuction(room.id),
      advanceAuction(room.id),
      advanceAuction(room.id),
    ]);

    // All should resolve cleanly
    expect(results.length).toBe(5);

    // Exactly 2 rounds should exist in the room: Round 1 (original) and Round 2 (unsold)
    const rounds = await prisma.auctionRound.findMany({
      where: { roomId: room.id },
      orderBy: { roundNumber: 'asc' },
    });
    expect(rounds.length).toBe(2);
    expect(rounds[0].roundNumber).toBe(1);
    expect(rounds[1].roundNumber).toBe(2);

    // Exactly 2 lots should exist across all rounds: 1 in Round 1, 1 in Round 2
    const lots = await prisma.auctionLot.findMany({
      where: { roomId: room.id },
    });
    expect(lots.length).toBe(2);
  });
});
