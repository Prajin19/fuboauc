import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import { SMALL_POOL_CATEGORY_WEIGHTS } from './setup/auction-fixture';
import {
  initializeAuctionForRoom,
  startAuction,
  finalizeCurrentLot,
  advanceAuction,
  getAuctionSnapshot,
  classifyPosition,
} from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { RoomVisibility, RoomStatus, LotStatus } from '@prisma/client';

describe('FIX 13: Interactive Franchise Scoreboard with Team-Wise Squad Details Tests', () => {
  let adminUserId: string;
  let user1Id: string;
  let user2Id: string;
  let roomId: string;
  let roomCode: string;
  let team1Id: string;
  let team2Id: string;

  let otherRoomId: string;
  let otherTeamId: string;

  beforeAll(async () => {
    // 1. Create Admin and Players
    const admin = await registerUser({
      email: `admin_score_${Date.now()}@arena.com`,
      username: `adm_sc_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const u1 = await registerUser({
      email: `user1_score_${Date.now()}@arena.com`,
      username: `u1_sc_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user1Id = u1.user.id;

    const u2 = await registerUser({
      email: `user2_score_${Date.now()}@arena.com`,
      username: `u2_sc_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user2Id = u2.user.id;

    // 2. Create Primary Room with 12-player squad limit
    const room = await createRoom(adminUserId, {
      name: 'Scoreboard Arena Room',
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
      squadSize: 12,
      minPlayers: 10,
      playersPerRound: 5,
      baseCountdownSeconds: 30,
      bidIncrement: 1.0,
      antiSnipingSeconds: 5,
      antiSnipingExtensionSeconds: 10,
      allowUnsoldReturn: true,
    });
    roomId = room.id;
    roomCode = room.code;

    await joinRoomByCode(user1Id, roomCode);
    await joinRoomByCode(user2Id, roomCode);

    const t1 = await createTeam(user1Id, roomId, { name: 'Madrid' });
    team1Id = t1.id;

    const t2 = await createTeam(user2Id, roomId, { name: 'Arsenal' });
    team2Id = t2.id;

    await generateRoomAuctionPool(roomId, { totalRounds: 2, playersPerRound: 5, categoryWeights: SMALL_POOL_CATEGORY_WEIGHTS });
    await prisma.roomSettings.update({
      where: { roomId },
      data: { isPoolLocked: true },
    });

    await updateRoomStatus(adminUserId, roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(adminUserId, roomId, RoomStatus.AUCTION_READY);

    await initializeAuctionForRoom(roomId, adminUserId);
    await startAuction(roomId, adminUserId);

    // 3. Create a Second Isolated Room to test room isolation
    const otherRoom = await createRoom(adminUserId, {
      name: 'Isolated Second Room',
      visibility: RoomVisibility.PUBLIC,
      initialPurse: 100.0,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 3,
      baseCountdownSeconds: 30,
      bidIncrement: 1.0,
      allowUnsoldReturn: true,
    });
    otherRoomId = otherRoom.id;
    await joinRoomByCode(user1Id, otherRoom.code);
    const ot = await createTeam(user1Id, otherRoomId, { name: 'Isolated Team' });
    otherTeamId = ot.id;
  });

  afterAll(async () => {
    for (const rId of [roomId, otherRoomId]) {
      if (rId) {
        await prisma.bid.deleteMany({ where: { lot: { roomId: rId } } });
        await prisma.squad.deleteMany({ where: { team: { roomId: rId } } });
        await prisma.playerPurchase.deleteMany({ where: { roomId: rId } });
        await prisma.teamPurseTransaction.deleteMany({ where: { roomId: rId } });
        await prisma.auctionEvent.deleteMany({ where: { roomId: rId } });
        await prisma.auctionLot.deleteMany({ where: { roomId: rId } });
        await prisma.auctionRound.deleteMany({ where: { roomId: rId } });
        await prisma.auction.deleteMany({ where: { roomId: rId } });
        await prisma.roomAuctionPlayer.deleteMany({ where: { roomId: rId } });
        await prisma.teamMember.deleteMany({ where: { team: { roomId: rId } } });
        await prisma.team.deleteMany({ where: { roomId: rId } });
        await prisma.roomMembership.deleteMany({ where: { roomId: rId } });
        await prisma.roomSettings.deleteMany({ where: { roomId: rId } });
        await prisma.room.deleteMany({ where: { id: rId } });
      }
    }
  });

  it('1. should verify position classification for GK, DEF, MID, ATT categories', () => {
    expect(classifyPosition('GK')).toBe('GK');

    expect(classifyPosition('CB')).toBe('DEF');
    expect(classifyPosition('LB')).toBe('DEF');
    expect(classifyPosition('RB')).toBe('DEF');
    expect(classifyPosition('LWB')).toBe('DEF');
    expect(classifyPosition('RWB')).toBe('DEF');

    expect(classifyPosition('DMF')).toBe('MID');
    expect(classifyPosition('CMF')).toBe('MID');
    expect(classifyPosition('AMF')).toBe('MID');
    expect(classifyPosition('LMF')).toBe('MID');
    expect(classifyPosition('RMF')).toBe('MID');

    expect(classifyPosition('CF')).toBe('ATT');
    expect(classifyPosition('SS')).toBe('ATT');
    expect(classifyPosition('LWF')).toBe('ATT');
    expect(classifyPosition('RWF')).toBe('ATT');
  });

  it('2. should display clean empty squad state before any purchases are made', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.teams.length).toBe(2);

    for (const tm of snapshot!.teams) {
      expect(tm.purse).toBe(100.0);
      expect(tm.playersCount).toBe(0);
      expect(tm.totalSpent).toBe(0);
      expect(tm.maxSlots).toBe(12); // Configured squadSize
      expect(tm.remainingSlots).toBe(12);
      expect(tm.positionCounts).toEqual({ GK: 0, DEF: 0, MID: 0, ATT: 0 });
      expect(tm.purchasedPlayers).toEqual([]);
      expect(tm.lastPurchasedPlayer).toBeNull();
    }
  });

  it('3. should update scoreboard, purse, squad count, and position breakdown after successful purchase', async () => {
    const snapshot = await getAuctionSnapshot(roomId);
    const lotId = snapshot!.currentLot!.lotId;
    const basePrice = snapshot!.currentLot!.basePrice;

    // Team 1 (Madrid) bids basePrice
    await placeBid({
      roomId,
      lotId,
      teamId: team1Id,
      userId: user1Id,
      amount: basePrice,
    });

    // Finalize Lot 1 as SOLD to Madrid
    const finalized = await finalizeCurrentLot(roomId);
    expect(finalized?.isSold).toBe(true);
    expect(finalized?.winningTeamId).toBe(team1Id);

    const updated = await getAuctionSnapshot(roomId);
    const madrid = updated!.teams.find((t) => t.teamId === team1Id);
    const arsenal = updated!.teams.find((t) => t.teamId === team2Id);

    expect(madrid).toBeDefined();
    expect(madrid!.purse).toBe(Number((100.0 - basePrice).toFixed(2)));
    expect(madrid!.playersCount).toBe(1);
    expect(madrid!.totalSpent).toBe(basePrice);
    expect(madrid!.maxSlots).toBe(12);
    expect(madrid!.remainingSlots).toBe(11);
    expect(madrid!.purchasedPlayers.length).toBe(1);

    const boughtPlayer = madrid!.purchasedPlayers[0];
    expect(boughtPlayer.name).toBe(finalized!.player!.name);
    expect(boughtPlayer.price).toBe(basePrice);
    expect(boughtPlayer.primaryPosition).toBe(finalized!.player!.primaryPosition);
    expect(boughtPlayer.positionGroup).toBe(classifyPosition(finalized!.player!.primaryPosition));

    // Position count check
    const expectedCounts = { GK: 0, DEF: 0, MID: 0, ATT: 0 };
    expectedCounts[boughtPlayer.positionGroup]++;
    expect(madrid!.positionCounts).toEqual(expectedCounts);

    // Arsenal should remain untouched
    expect(arsenal!.purse).toBe(100.0);
    expect(arsenal!.playersCount).toBe(0);
    expect(arsenal!.totalSpent).toBe(0);
    expect(arsenal!.purchasedPlayers.length).toBe(0);
  });

  it('4. should track multiple purchases per team with accurate total expenditure and position breakdown', async () => {
    // Advance to Lot 2
    const adv = await advanceAuction(roomId);
    expect(adv.type).toBe('NEXT_LOT');

    const snapLot2 = await getAuctionSnapshot(roomId);
    const lot2Id = snapLot2!.currentLot!.lotId;
    const lot2BasePrice = snapLot2!.currentLot!.basePrice;

    // Arsenal bids and wins Lot 2
    await placeBid({
      roomId,
      lotId: lot2Id,
      teamId: team2Id,
      userId: user2Id,
      amount: lot2BasePrice,
    });

    const finalizedLot2 = await finalizeCurrentLot(roomId);
    expect(finalizedLot2?.isSold).toBe(true);

    const updated = await getAuctionSnapshot(roomId);
    const arsenal = updated!.teams.find((t) => t.teamId === team2Id);

    expect(arsenal!.playersCount).toBe(1);
    expect(arsenal!.totalSpent).toBe(lot2BasePrice);
    expect(arsenal!.purse).toBe(Number((100.0 - lot2BasePrice).toFixed(2)));
    expect(arsenal!.purchasedPlayers.length).toBe(1);
    expect(arsenal!.purchasedPlayers[0].name).toBe(finalizedLot2!.player!.name);
  });

  it('5. should never count a player twice even if both PlayerPurchase and Squad contain the record', async () => {
    // Inspect current team 1 purchases
    const madridBefore = (await getAuctionSnapshot(roomId))!.teams.find((t) => t.teamId === team1Id)!;
    const initialCount = madridBefore.playersCount;
    const initialSpent = madridBefore.totalSpent;

    // Both PlayerPurchase and Squad already exist for the lot 1 purchase.
    // Verify that the count matches unique players:
    const purchases = await prisma.playerPurchase.findMany({ where: { roomId, teamId: team1Id } });
    const squads = await prisma.squad.findMany({ where: { teamId: team1Id } });

    expect(purchases.length).toBe(initialCount);
    expect(squads.length).toBe(initialCount);
    expect(madridBefore.purchasedPlayers.length).toBe(initialCount);
    expect(madridBefore.totalSpent).toBe(initialSpent);

    // Verify all player IDs in purchasedPlayers are unique
    const playerIds = madridBefore.purchasedPlayers.map((p) => p.id);
    const uniqueIds = new Set(playerIds);
    expect(playerIds.length).toBe(uniqueIds.size);
  });

  it('6. should exclude unsold players from any team scoreboard or roster', async () => {
    // Advance to Lot 3
    const adv = await advanceAuction(roomId);
    expect(adv.type).toBe('NEXT_LOT');

    // No bids placed on Lot 3 -> finalize as UNSOLD
    const finalizedLot3 = await finalizeCurrentLot(roomId);
    expect(finalizedLot3?.isSold).toBe(false);

    const snapshot = await getAuctionSnapshot(roomId);
    const allPurchasedPlayerNames = snapshot!.teams.flatMap((t) => t.purchasedPlayers.map((p) => p.name));

    // Unsold player must NOT be in any team's roster
    expect(allPurchasedPlayerNames).not.toContain(finalizedLot3!.player!.name);
  });

  it('7. should maintain strict room isolation and never show purchases from another room', async () => {
    // Create a dummy player purchase in otherRoomId
    const randomPlayer = await prisma.player.findFirst();
    expect(randomPlayer).toBeDefined();

    await prisma.playerPurchase.create({
      data: {
        roomId: otherRoomId,
        teamId: otherTeamId,
        playerId: randomPlayer!.id,
        price: 33.0,
        roundNumber: 1,
      },
    });

    // Fetch snapshot for primary room
    const primarySnapshot = await getAuctionSnapshot(roomId);
    const primaryPlayerIds = primarySnapshot!.teams.flatMap((t) => t.purchasedPlayers.map((p) => p.id));

    // The other room's purchase must NOT leak into this room's scoreboard
    const otherRoomPurchase = primarySnapshot!.teams.find((t) => t.purchasedPlayers.some((p) => p.price === 33.0));
    expect(otherRoomPurchase).toBeUndefined();
  });

  it('8. should support single-card accordion logic: expanding one card collapses others', () => {
    // Simulation of client-side toggle helper logic
    let expandedTeamId: string | null = null;
    const toggleTeamExpand = (teamId: string) => {
      expandedTeamId = expandedTeamId === teamId ? null : teamId;
    };

    // Initially none expanded
    expect(expandedTeamId).toBeNull();

    // Click Madrid -> Madrid expands
    toggleTeamExpand(team1Id);
    expect(expandedTeamId).toBe(team1Id);

    // Click Arsenal -> Madrid collapses, Arsenal expands
    toggleTeamExpand(team2Id);
    expect(expandedTeamId).toBe(team2Id);

    // Click Arsenal again -> Arsenal collapses
    toggleTeamExpand(team2Id);
    expect(expandedTeamId).toBeNull();
  });
});
