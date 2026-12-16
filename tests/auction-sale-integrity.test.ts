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
  endAuction,
} from '../src/modules/auction/auction-state.service';
import { placeBid, BiddingValidationError } from '../src/modules/auction/bidding.service';
import { RoomVisibility, RoomStatus, LotStatus, AuctionStatus } from '@prisma/client';

/**
 * Regression tests for P0 C2: a player must never be marked SOLD unless the complete
 * purchase (purse, PlayerPurchase, Squad, ledger, event) commits atomically, on every
 * lot-closing path. Runs only against the guarded fuboauc_test database.
 */

/**
 * Every team's starting purse. A bid must leave money for a legal eleven, so with $100M the
 * randomly drawn opening lot is sometimes priced above the team's maximum affordable bid. These
 * tests check that sales are recorded atomically, not purse limits, so give each team the most
 * a room allows: every opening bid is then affordable.
 */
const PURSE = 1000;
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const createdRoomIds: string[] = [];
const createdUserIds: string[] = [];
let seq = 0;

interface Arena {
  roomId: string;
  adminId: string;
  bidderA: { userId: string; teamId: string };
  bidderB: { userId: string; teamId: string };
}

async function newUser(tag: string) {
  seq++;
  const res = await registerUser({
    email: `si_${tag}_${seq}_${stamp}@sale.test`,
    username: `si${tag}${seq}${stamp}`.slice(0, 20),
    password: 'Password123!',
  });
  createdUserIds.push(res.user.id);
  return res.user.id;
}

/** Fresh room with an active first lot (no socket server => no background timer). */
async function setupArena(): Promise<Arena> {
  const adminId = await newUser('ad');
  const aId = await newUser('a');
  const bId = await newUser('b');

  const room = await createRoom(adminId, {
    name: `Sale Integrity ${seq}`,
    visibility: RoomVisibility.PRIVATE,
    initialPurse: PURSE,
    squadSize: 15,
    minPlayers: 11,
    playersPerRound: 4,
  } as any);
  createdRoomIds.push(room.id);

  await joinRoomByCode(aId, room.code);
  await joinRoomByCode(bId, room.code);
  const teamA = await createTeam(aId, room.id, { name: `Alpha ${seq}` });
  const teamB = await createTeam(bId, room.id, { name: `Bravo ${seq}` });

  await generateRoomAuctionPool(room.id, { totalRounds: 2, categoryWeights: SMALL_POOL_CATEGORY_WEIGHTS } as any);
  await prisma.roomSettings.update({ where: { roomId: room.id }, data: { isPoolLocked: true } });
  await updateRoomStatus(adminId, room.id, RoomStatus.REGISTRATION_CLOSED);
  await updateRoomStatus(adminId, room.id, RoomStatus.AUCTION_READY);
  await initializeAuctionForRoom(room.id, adminId);
  await startAuction(room.id, adminId);

  return {
    roomId: room.id,
    adminId,
    bidderA: { userId: aId, teamId: teamA.id },
    bidderB: { userId: bId, teamId: teamB.id },
  };
}

async function currentLot(roomId: string) {
  const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId } });
  return prisma.auctionLot.findUniqueOrThrow({ where: { id: auction.currentLotId! } });
}

/** Simulates "timer expired but the sale has not been processed yet". */
async function expireCurrentLot(roomId: string, msAgo = 2000) {
  const lot = await currentLot(roomId);
  const past = new Date(Date.now() - msAgo);
  await prisma.auctionLot.update({ where: { id: lot.id }, data: { timerEndsAt: past } });
  await prisma.auction.update({ where: { roomId }, data: { timerEndsAt: past } });
  return lot;
}

async function bidOpening(arena: Arena, who: 'A' | 'B' = 'A') {
  const lot = await currentLot(arena.roomId);
  const b = who === 'A' ? arena.bidderA : arena.bidderB;
  await placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: b.teamId, userId: b.userId, amount: lot.basePrice });
  return { lot, price: lot.basePrice, teamId: b.teamId };
}

async function financialRecordsFor(roomId: string, lotId: string, playerId: string) {
  const [purchases, squads, ledger, soldEvents, unsoldEvents] = await Promise.all([
    prisma.playerPurchase.findMany({ where: { roomId, playerId } }),
    prisma.squad.findMany({ where: { playerId, team: { roomId } } }),
    prisma.teamPurseTransaction.findMany({ where: { roomId, referenceId: lotId } }),
    prisma.auctionEvent.findMany({ where: { roomId, type: 'PLAYER_SOLD', playerId } }),
    prisma.auctionEvent.findMany({ where: { roomId, type: 'PLAYER_UNSOLD', playerId } }),
  ]);
  return { purchases, squads, ledger, soldEvents, unsoldEvents };
}

/** Global invariant: no SOLD lot exists without exactly one matching purchase, squad row and ledger row. */
async function assertRoomFinancialIntegrity(roomId: string) {
  const soldLots = await prisma.auctionLot.findMany({ where: { roomId, status: LotStatus.SOLD } });
  for (const lot of soldLots) {
    const r = await financialRecordsFor(roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(1);
    expect(r.purchases[0].teamId).toBe(lot.soldToTeamId);
    expect(r.purchases[0].price).toBe(lot.soldPrice);
    expect(r.squads).toHaveLength(1);
    expect(r.squads[0].teamId).toBe(lot.soldToTeamId);
    expect(r.ledger).toHaveLength(1);
    expect(r.ledger[0].amount).toBe(-(lot.soldPrice as number));
    expect(r.soldEvents).toHaveLength(1);
  }
  const teams = await prisma.team.findMany({ where: { roomId } });
  for (const t of teams) {
    const spent = await prisma.playerPurchase.aggregate({ where: { teamId: t.id }, _sum: { price: true } });
    const ledger = await prisma.teamPurseTransaction.aggregate({ where: { teamId: t.id }, _sum: { amount: true } });
    expect(t.purse).toBeCloseTo(t.initialPurse - (spent._sum.price || 0), 6);
    expect(ledger._sum.amount || 0).toBeCloseTo(-(spent._sum.price || 0), 6);
  }
}

describe('P0 C2 — Lot sale integrity across every closing path', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });

  afterAll(async () => {
    for (const roomId of createdRoomIds) {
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
    await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  // ---------------------------------------------------------------------------
  it('1. admin advance after timer expiry with a winning bid completes the full purchase', async () => {
    const arena = await setupArena();
    const { lot, price, teamId } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);

    const adv = await advanceAuction(arena.roomId);
    expect(adv.type).not.toBe('AUCTION_COMPLETED');

    const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(closed.status).toBe(LotStatus.SOLD);
    expect(closed.soldToTeamId).toBe(teamId);
    expect(closed.soldPrice).toBe(price);

    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(1);
    expect(r.purchases[0]).toMatchObject({ teamId, price });
    expect(r.squads).toHaveLength(1);
    expect(r.squads[0]).toMatchObject({ teamId, purchasePrice: price, acquiredVia: 'AUCTION' });
    expect(r.ledger).toHaveLength(1);
    expect(r.ledger[0].amount).toBe(-price);

    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    expect(team.purse).toBeCloseTo(PURSE - price, 6);
    expect(r.ledger[0].balanceAfter).toBeCloseTo(team.purse, 6);

    expect(r.soldEvents).toHaveLength(1);
    expect((r.soldEvents[0].details as any).closedBy).toBe('ADVANCE');
    expect(r.soldEvents[0].userId).toBe(arena.bidderA.userId);

    const rap = await prisma.roomAuctionPlayer.findUniqueOrThrow({
      where: { roomId_playerId: { roomId: arena.roomId, playerId: lot.playerId } },
    });
    expect(rap.status).toBe('SOLD');

    // Auction moved on to the next lot
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(auction.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(auction.currentLotId).not.toBe(lot.id);

    await assertRoomFinancialIntegrity(arena.roomId);
  });

  it('2. admin advance after timer expiry with no bids marks the player UNSOLD and charges nobody', async () => {
    const arena = await setupArena();
    const lot = await expireCurrentLot(arena.roomId);

    await advanceAuction(arena.roomId);

    const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(closed.status).toBe(LotStatus.UNSOLD);
    expect(closed.soldToTeamId).toBeNull();

    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(0);
    expect(r.squads).toHaveLength(0);
    expect(r.ledger).toHaveLength(0);
    expect(r.soldEvents).toHaveLength(0);
    expect(r.unsoldEvents).toHaveLength(1);

    const rap = await prisma.roomAuctionPlayer.findUniqueOrThrow({
      where: { roomId_playerId: { roomId: arena.roomId, playerId: lot.playerId } },
    });
    expect(rap.status).toBe('UNSOLD'); // eligible for the existing unsold-return workflow

    const teams = await prisma.team.findMany({ where: { roomId: arena.roomId } });
    for (const t of teams) expect(t.purse).toBe(PURSE);
  });

  it('3. admin advance while the lot is still running changes nothing (idempotent)', async () => {
    const arena = await setupArena();
    const { lot } = await bidOpening(arena, 'A');

    const adv = await advanceAuction(arena.roomId);
    expect(adv.type).toBe('NEXT_LOT');
    expect((adv as any).lot.id).toBe(lot.id);

    const still = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(still.status).toBe(LotStatus.IN_AUCTION);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
  });

  it('4. simultaneous timer completion and admin advance process the lot exactly once', async () => {
    const arena = await setupArena();
    const { lot, price, teamId } = await bidOpening(arena, 'B');
    await expireCurrentLot(arena.roomId);

    const results = await Promise.allSettled([
      finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' }),
      advanceAuction(arena.roomId),
      finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'RECOVERY' }),
      advanceAuction(arena.roomId),
    ]);
    for (const r of results) expect(r.status).toBe('fulfilled');

    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(1);
    expect(r.squads).toHaveLength(1);
    expect(r.ledger).toHaveLength(1);
    expect(r.soldEvents).toHaveLength(1);

    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    expect(team.purse).toBeCloseTo(PURSE - price, 6);
    await assertRoomFinancialIntegrity(arena.roomId);
  });

  it('5. duplicate sale-processing requests cannot charge twice', async () => {
    const arena = await setupArena();
    const { lot, price, teamId } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);

    const results = await Promise.all(
      Array.from({ length: 6 }, () => finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' }))
    );
    const fresh = results.filter((x) => x && !x.alreadyClosed);
    const dupes = results.filter((x) => x && x.alreadyClosed);
    expect(fresh).toHaveLength(1);
    expect(dupes).toHaveLength(5);
    for (const x of results) {
      expect(x?.isSold).toBe(true);
      expect(x?.winningTeamId).toBe(teamId);
      expect(x?.winningPrice).toBe(price);
    }

    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(1);
    expect(r.ledger).toHaveLength(1);
    expect(r.soldEvents).toHaveLength(1);
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    expect(team.purse).toBeCloseTo(PURSE - price, 6);
  });

  it('6. admin end auction while a lot awaits sale processing performs the full purchase', async () => {
    const arena = await setupArena();
    const { lot, price, teamId } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);

    const res = await endAuction(arena.roomId, arena.adminId);
    expect(res.alreadyCompleted).toBe(false);

    const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(closed.status).toBe(LotStatus.SOLD);
    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(1);
    expect(r.squads).toHaveLength(1);
    expect(r.ledger).toHaveLength(1);
    expect((r.soldEvents[0].details as any).closedBy).toBe('ADMIN_END');

    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    expect(team.purse).toBeCloseTo(PURSE - price, 6);

    const room = await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId }, include: { auction: true } });
    expect(room.status).toBe(RoomStatus.TRADING);
    expect(room.auction?.status).toBe(AuctionStatus.AUCTION_COMPLETED);
    expect(await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: LotStatus.IN_AUCTION } })).toBe(0);

    await assertRoomFinancialIntegrity(arena.roomId);
  });

  it('7. admin end racing with timer completion still yields exactly one purchase', async () => {
    const arena = await setupArena();
    const { lot } = await bidOpening(arena, 'B');
    await expireCurrentLot(arena.roomId);

    const results = await Promise.allSettled([
      endAuction(arena.roomId, arena.adminId),
      finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' }),
      advanceAuction(arena.roomId),
    ]);
    for (const r of results) expect(r.status).toBe('fulfilled');

    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(1);
    expect(r.ledger).toHaveLength(1);
    expect(r.soldEvents).toHaveLength(1);
    await assertRoomFinancialIntegrity(arena.roomId);
  });

  it('8. insufficient purse aborts the sale: nothing is marked SOLD and nothing is written', async () => {
    const arena = await setupArena();
    const { lot, price, teamId } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);

    // Simulate an external/corrupted purse below the winning bid.
    await prisma.team.update({ where: { id: teamId }, data: { purse: price / 4 } });

    await expect(advanceAuction(arena.roomId)).rejects.toThrow(/Insufficient purse/);
    await expect(finalizeCurrentLot(arena.roomId)).rejects.toThrow(/Insufficient purse/);
    await expect(endAuction(arena.roomId, arena.adminId)).rejects.toThrow(/Insufficient purse/);

    const still = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(still.status).toBe(LotStatus.IN_AUCTION);
    expect(still.soldToTeamId).toBeNull();
    const r = await financialRecordsFor(arena.roomId, lot.id, lot.playerId);
    expect(r.purchases).toHaveLength(0);
    expect(r.squads).toHaveLength(0);
    expect(r.ledger).toHaveLength(0);
    expect(r.soldEvents).toHaveLength(0);
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    expect(team.purse).toBeCloseTo(price / 4, 6);
    const rap = await prisma.roomAuctionPlayer.findUniqueOrThrow({
      where: { roomId_playerId: { roomId: arena.roomId, playerId: lot.playerId } },
    });
    expect(rap.status).toBe('CURRENT');
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(auction.status).toBe(AuctionStatus.LOT_ACTIVE);

    // Once the purse is valid again the same lot sells exactly once.
    await prisma.team.update({ where: { id: teamId }, data: { purse: PURSE } });
    const ok = await finalizeCurrentLot(arena.roomId, { requireExpired: true });
    expect(ok?.isSold).toBe(true);
    await assertRoomFinancialIntegrity(arena.roomId);
  });

  it('9. a failure mid-transaction rolls back purse, purchase and ledger completely', async () => {
    const arena = await setupArena();
    const { lot, price, teamId } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);

    // Inject a conflicting Squad row: squad.create fails AFTER the purse debit and
    // PlayerPurchase insert have already executed inside the transaction.
    const injected = await prisma.squad.create({
      data: { teamId, playerId: lot.playerId, purchasePrice: 0.5, acquiredVia: 'TRADE' },
    });

    await expect(finalizeCurrentLot(arena.roomId)).rejects.toThrow();

    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    expect(team.purse).toBe(PURSE);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
    expect(await prisma.teamPurseTransaction.count({ where: { roomId: arena.roomId } })).toBe(0);
    expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: 'PLAYER_SOLD' } })).toBe(0);
    const still = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(still.status).toBe(LotStatus.IN_AUCTION);

    await prisma.squad.delete({ where: { id: injected.id } });
    const ok = await finalizeCurrentLot(arena.roomId);
    expect(ok?.isSold).toBe(true);
    expect(ok?.winningPrice).toBe(price);
    await assertRoomFinancialIntegrity(arena.roomId);
  });

  it('10. a lot whose winner does not match the highest accepted bid is never sold', async () => {
    const arena = await setupArena();
    const { lot } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);
    await prisma.auctionLot.update({ where: { id: lot.id }, data: { currentWinningTeamId: arena.bidderB.teamId } });

    await expect(advanceAuction(arena.roomId)).rejects.toThrow(/does not match the highest accepted bid/);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);
  });

  it('11. a late bid is rejected once the lot has been conclusively closed (even inside the grace window)', async () => {
    const arena = await setupArena();
    const { lot, price } = await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId, 200); // expired 200 ms ago: inside the 500 ms bid grace window

    const fin = await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
    expect(fin?.isSold).toBe(true);

    await expect(
      placeBid({
        roomId: arena.roomId,
        lotId: lot.id,
        teamId: arena.bidderB.teamId,
        userId: arena.bidderB.userId,
        amount: price + 5,
      })
    ).rejects.toBeInstanceOf(BiddingValidationError);

    const closed = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(closed.soldToTeamId).toBe(arena.bidderA.teamId);
    expect(closed.currentWinningTeamId).toBe(arena.bidderA.teamId);
    expect(await prisma.bid.count({ where: { lotId: lot.id } })).toBe(1);
  });

  it('12. timer completion respects an anti-sniping extension (lot stays live, nothing sold)', async () => {
    const arena = await setupArena();
    const { lot } = await bidOpening(arena, 'A');
    // Auction row says expired, but the authoritative lot deadline was extended.
    await prisma.auction.update({ where: { roomId: arena.roomId }, data: { timerEndsAt: new Date(Date.now() - 1000) } });
    await prisma.auctionLot.update({ where: { id: lot.id }, data: { timerEndsAt: new Date(Date.now() + 8000) } });

    const fin = await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
    expect(fin?.notExpired).toBe(true);
    expect(fin?.isSold).toBe(false);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(LotStatus.IN_AUCTION);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(0);
    expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: 'PLAYER_UNSOLD' } })).toBe(0);
  });

  it('13. a full multi-lot run through every path leaves no SOLD player without financial records', async () => {
    const arena = await setupArena();

    // Lot 1: sold via timer path
    await bidOpening(arena, 'A');
    await expireCurrentLot(arena.roomId);
    await finalizeCurrentLot(arena.roomId, { requireExpired: true, source: 'TIMER' });
    await advanceAuction(arena.roomId);

    // Lot 2: sold via admin advance on an expired lot
    await bidOpening(arena, 'B');
    await expireCurrentLot(arena.roomId);
    await advanceAuction(arena.roomId);

    // Lot 3: unsold via advance
    await expireCurrentLot(arena.roomId);
    await advanceAuction(arena.roomId);

    // Lot 4: sold via admin end
    await bidOpening(arena, 'A');
    await endAuction(arena.roomId, arena.adminId);

    expect(await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: LotStatus.SOLD } })).toBe(3);
    expect(await prisma.playerPurchase.count({ where: { roomId: arena.roomId } })).toBe(3);
    expect(await prisma.teamPurseTransaction.count({ where: { roomId: arena.roomId } })).toBe(3);

    // No RoomAuctionPlayer is SOLD without a purchase
    const soldPool = await prisma.roomAuctionPlayer.findMany({ where: { roomId: arena.roomId, status: 'SOLD' } });
    for (const ap of soldPool) {
      expect(
        await prisma.playerPurchase.count({ where: { roomId: arena.roomId, playerId: ap.playerId } })
      ).toBe(1);
    }
    await assertRoomFinancialIntegrity(arena.roomId);
  });
});
