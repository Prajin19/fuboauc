import { describe, it, expect, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, joinRoomByCode, updateRoomStatus } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool } from '../src/modules/auction/player-randomization.service';
import {
  advanceAuction,
  finalizeCurrentLot,
  getAuctionSnapshot,
  initializeAuctionForRoom,
  startAuction,
} from '../src/modules/auction/auction-state.service';
import {
  availablePlayersWithPrices,
  calculateMaximumAffordableBid,
  placeBid,
} from '../src/modules/auction/bidding.service';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { POST as resumeUnsoldRoute } from '../src/app/api/rooms/[code]/auction/resume-unsold/route';
import { cheapestCompletion, PositionedPlayer } from '../src/modules/squad/squad-positions';
import { AuctionEventType, AuctionMode, LotStatus, PlayerPosition, RoomStatus, RoomVisibility } from '@prisma/client';
import { createAuctionFixture, Arena } from './setup/auction-fixture';

/**
 * Money for missing positions (a bid must leave enough to complete a legal eleven) and
 * the auction ending on its own once leftover players stop selling or no team can afford any
 * player left. Test DB only.
 */
const P = PlayerPosition;
let seq = 0;
const pl = (primary: PlayerPosition, secondary: PlayerPosition | null = null) => ({
  id: `m${++seq}`,
  primaryPosition: primary,
  secondaryPosition: secondary,
});
const fourFourTwo = () => [P.GK, P.LB, P.CB, P.CB, P.RB, P.LMF, P.CMF, P.CMF, P.RMF, P.CF, P.CF].map((x) => pl(x));

describe('cheapest completion of a legal eleven (pure)', () => {
  it('buys the cheapest player for each missing position', () => {
    const squad = fourFourTwo().filter((p) => p.primaryPosition !== P.LB);
    const plan = cheapestCompletion(squad, [
      { ...pl(P.LB), price: 3 },
      { ...pl(P.LB), price: 1.5 },
      { ...pl(P.CF), price: 0.5 },
    ]);
    expect(plan).toMatchObject({ cost: 1.5, additions: 1, missing: [P.LB] });
  });

  it('adds the cheapest other players to reach the protected squad size', () => {
    const squad = fourFourTwo().filter((p) => p.primaryPosition !== P.LB);
    const plan = cheapestCompletion(
      squad,
      [{ ...pl(P.LB), price: 3 }, { ...pl(P.LB), price: 1.5 }, { ...pl(P.CF), price: 0.5 }],
      3
    );
    expect(plan!.cost).toBe(1.5 + 0.5 + 3);
  });

  it('uses a two-position player where he saves the most', () => {
    const squad = fourFourTwo().filter((p) => p.primaryPosition !== P.LB && p.id !== fourFourTwo()[2].id);
    const noLeftBackOneCentreBack = fourFourTwo().filter((p, i) => p.primaryPosition !== P.LB && i !== 2);
    expect(noLeftBackOneCentreBack.filter((p) => p.primaryPosition === P.CB)).toHaveLength(1);
    const plan = cheapestCompletion(noLeftBackOneCentreBack, [
      { ...pl(P.LB, P.CB), price: 1 },
      { ...pl(P.LB), price: 5 },
      { ...pl(P.CB), price: 4 },
    ]);
    expect(plan!.cost).toBe(5); // the dual player at left-back (1) plus the 4.0 centre-back
    expect([...plan!.missing].sort()).toEqual([P.CB, P.LB].sort());
    expect(squad.length).toBeGreaterThan(0);
  });

  it('returns null when no formation can be completed from what is left', () => {
    const squad = fourFourTwo().filter((p) => p.primaryPosition !== P.GK);
    expect(cheapestCompletion(squad, [{ ...pl(P.CF), price: 0.5 }])).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
const fx = createAuctionFixture('mn');
const roomIds: string[] = [];
const userIds: string[] = [];
const tokens = new Map<string, string>();
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

// One delete per table for all of this file's rooms (children before parents), and an explicit
// timeout: Vitest's 10 s hook default is too tight for this cleanup under full-suite load.
afterAll(async () => {
  await fx.cleanup();
  const roomId = { in: roomIds };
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
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}, 60_000);

/**
 * Catalog players by main position that are not in `exclude` (also marks them taken).
 * Nobody picked can also cover a full-back spot, so the full-backs stay genuinely missing.
 */
async function take(positions: PlayerPosition[], exclude: Set<string>) {
  const out = [];
  for (const pos of positions) {
    const p = await prisma.player.findFirstOrThrow({
      where: {
        primaryPosition: pos,
        id: { notIn: Array.from(exclude) },
        OR: [{ secondaryPosition: null }, { secondaryPosition: { notIn: [P.LB, P.RB] } }],
      },
      orderBy: { id: 'asc' },
    });
    exclude.add(p.id);
    out.push(p);
  }
  return out;
}

async function poolIds(roomId: string) {
  return new Set((await prisma.roomAuctionPlayer.findMany({ where: { roomId }, select: { playerId: true } })).map((p) => p.playerId));
}

async function giveSquad(teamId: string, players: Array<{ id: string }>) {
  await prisma.squad.createMany({ data: players.map((p) => ({ teamId, playerId: p.id, purchasePrice: 1, acquiredVia: 'AUCTION' as const })) });
}

/** Make the current lot a striker nobody owns (so it fills none of the missing positions). */
async function strikerOnTheBlock(arena: Arena, taken: Set<string>) {
  const lot = await fx.currentLot(arena.roomId);
  const [striker] = await take([P.CF], taken);
  await prisma.auctionLot.update({ where: { id: lot.id }, data: { playerId: striker.id } });
  return { lot, striker };
}

describe('a bid must leave money for the positions still missing', () => {
  it('auction-mode room: the maximum affordable bid keeps money for the cheapest full-backs, and a higher bid is refused', async () => {
    const arena = await fx.setupArena({ auctionMode: AuctionMode.RUSH });
    const taken = await poolIds(arena.roomId);
    // Team A: a 4-3-3 without its full-backs, $20M.
    const squad = await take([P.GK, P.CB, P.CB, P.DMF, P.CMF, P.CMF, P.LWF, P.CF, P.RWF], taken);
    await giveSquad(arena.bidderA.teamId, squad);
    await prisma.team.update({ where: { id: arena.bidderA.teamId }, data: { purse: 20 } });
    // The only full-backs left: a left-back at $6M and a right-back at $5M.
    await prisma.roomAuctionPlayer.updateMany({ where: { roomId: arena.roomId }, data: { basePriceSnapshot: 30 } });
    const [lb, rb] = await take([P.LB, P.RB], taken);
    await prisma.roomAuctionPlayer.createMany({
      data: [
        { roomId: arena.roomId, playerId: lb.id, selectionOrder: 900, assignedRound: 99, basePriceSnapshot: 6, playerSnapshot: {} },
        { roomId: arena.roomId, playerId: rb.id, selectionOrder: 901, assignedRound: 99, basePriceSnapshot: 5, playerSnapshot: {} },
      ],
    });
    const { lot, striker } = await strikerOnTheBlock(arena, taken);

    const market = await availablePlayersWithPrices(prisma, arena.roomId, AuctionMode.RUSH, [striker.id]);
    const expected = cheapestCompletion([...squad, striker], market, 11 - (9 + 1));
    expect(expected!.missing.sort()).toEqual([P.LB, P.RB].sort());

    const afford = await calculateMaximumAffordableBid(prisma, arena.roomId, arena.bidderA.teamId, striker.id, true);
    expect(afford.requiredReserve).toBe(expected!.cost);
    expect(afford.reservedForPositions.sort()).toEqual([P.LB, P.RB].sort());
    expect(afford.maxAffordableBid).toBe(Number((20 - expected!.cost).toFixed(2)));

    // More than the team may spend, and not below the lot's opening (catalog) price.
    const bid = Math.max(lot.basePrice, afford.maxAffordableBid + 0.5);
    await expect(
      placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderA.teamId, userId: arena.bidderA.userId, amount: bid })
    ).rejects.toThrow(/Bid rejected!.*left-back.*right-back|Bid rejected!.*right-back.*left-back/);
  }, 60_000);

  it('auction-mode room: the money kept back counts a player who went unsold at the $0.5M re-offer price', async () => {
    const arena = await fx.setupArena({ auctionMode: AuctionMode.RUSH });
    await prisma.roomAuctionPlayer.updateMany({ where: { roomId: arena.roomId }, data: { basePriceSnapshot: 5 } });
    const before = new Map(
      (await availablePlayersWithPrices(prisma, arena.roomId, AuctionMode.RUSH)).map((p) => [p.id, p.price])
    );
    const first = await fx.currentLot(arena.roomId);
    expect(await passUnsold(arena.roomId)).toBe('NEXT_LOT');

    const market = await availablePlayersWithPrices(prisma, arena.roomId, AuctionMode.RUSH);
    expect(market.length).toBeGreaterThan(1);
    for (const p of market) {
      expect([p.id, p.price]).toEqual([p.id, p.id === first.playerId ? 0.5 : before.get(p.id)]);
    }
  }, 60_000);

  it('legacy room: a bid that leaves less than the cheapest missing left-back costs is refused; buying the left-back is not', async () => {
    const arena = await fx.setupArena({ auctionMode: null });
    const taken = await poolIds(arena.roomId);
    const squad = await take([P.GK, P.CB, P.CB, P.RB, P.DMF, P.CMF, P.CMF, P.LWF, P.CF, P.RWF], taken);
    await giveSquad(arena.bidderA.teamId, squad);
    await prisma.roomAuctionPlayer.updateMany({ where: { roomId: arena.roomId }, data: { basePriceSnapshot: 30 } });
    const [lb] = await take([P.LB], taken);
    await prisma.roomAuctionPlayer.create({
      data: { roomId: arena.roomId, playerId: lb.id, selectionOrder: 900, assignedRound: 99, basePriceSnapshot: 5, playerSnapshot: {} },
    });
    const { lot } = await strikerOnTheBlock(arena, taken);
    // Enough for the striker at his opening price, but then $0.5M short of the $5M left-back.
    await prisma.team.update({ where: { id: arena.bidderA.teamId }, data: { purse: lot.basePrice + 4.5 } });

    await expect(
      placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderA.teamId, userId: arena.bidderA.userId, amount: lot.basePrice })
    ).rejects.toThrow(/must keep \$5\.00M to buy a left-back/);

    // The left-back himself may be bought with that money.
    await prisma.auctionLot.update({ where: { id: lot.id }, data: { playerId: lb.id } });
    const ok = await placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderA.teamId, userId: arena.bidderA.userId, amount: lot.basePrice });
    expect(ok.success).toBe(true);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
async function newUser(tag: string) {
  seq++;
  const res = await registerUser({
    email: `mn_${tag}_${seq}_${stamp}@fixture.test`,
    username: `mn${tag}${seq}${stamp}`.slice(0, 20),
    password: 'Password123!',
  });
  userIds.push(res.user.id);
  tokens.set(res.user.id, res.token);
  return res.user.id;
}

/** An auction with a single goalkeeper in the pool, priced at `price`, already started. */
async function singlePlayerAuction(mode: AuctionMode | null, price: number) {
  const adminId = await newUser('ad');
  const room = await createRoom(adminId, {
    name: `Leftovers ${mode ?? 'legacy'} ${price}`,
    visibility: RoomVisibility.PRIVATE,
    maxTeams: 4,
    playersPerRound: 1,
    auctionMode: mode,
  } as any);
  roomIds.push(room.id);
  for (const tag of ['a', 'b']) {
    const uid = await newUser(tag);
    await joinRoomByCode(uid, room.code);
    await createTeam(uid, room.id, { name: `Team ${tag} ${seq} ${stamp}` });
  }
  await generateRoomAuctionPool(room.id, {
    totalRounds: 1,
    playersPerRound: 1,
    roundComposition: { goalkeepers: 1, defenders: 0, midfielders: 0, attackers: 0 },
  } as any);
  await prisma.roomAuctionPlayer.updateMany({ where: { roomId: room.id }, data: { basePriceSnapshot: price } });
  await prisma.roomSettings.update({ where: { roomId: room.id }, data: { isPoolLocked: true } });
  await updateRoomStatus(adminId, room.id, RoomStatus.REGISTRATION_CLOSED);
  await updateRoomStatus(adminId, room.id, RoomStatus.AUCTION_READY);
  await initializeAuctionForRoom(room.id, adminId);
  await startAuction(room.id, adminId);
  stopLotTimer(room.id);
  return { roomId: room.id, code: room.code, adminId };
}

/** Closes the current lot unsold and advances. */
async function passUnsold(roomId: string) {
  await finalizeCurrentLot(roomId);
  const res = await advanceAuction(roomId);
  stopLotTimer(roomId);
  return res.type;
}

describe('the auction ends on its own once leftover players stop selling', () => {
  it('legacy prices never drop: one re-offer, then the auction completes', async () => {
    const a = await singlePlayerAuction(null, 3);
    expect(await passUnsold(a.roomId)).toBe('UNSOLD_ROUND');
    expect((await fx.currentLot(a.roomId)).basePrice).toBe(3); // a legacy re-offer keeps the player's price
    expect(await passUnsold(a.roomId)).toBe('AUCTION_COMPLETED');

    const ev = await prisma.auctionEvent.findFirstOrThrow({ where: { roomId: a.roomId, type: AuctionEventType.AUCTION_COMPLETED } });
    expect((ev.details as any).leftoversStoppedSelling).toBe(true);
    const snap = await getAuctionSnapshot(a.roomId, a.adminId);
    expect(snap!.auctionStatus).toBe('AUCTION_COMPLETED');
    expect(snap!.roomStatus).toBe(RoomStatus.TRADING);
    // The room moves on to trading: a finished auction is never reopened.
    expect(snap!.canResumeUnsold).toBe(false);
  }, 60_000);

  it.each([AuctionMode.RUSH, AuctionMode.FINANCIAL_STRATEGY])(
    '%s: the first re-offer already opens at $0.5M, so a re-offer that sells nothing ends the auction',
    async (mode) => {
      const a = await singlePlayerAuction(mode, 9);
      expect(await passUnsold(a.roomId)).toBe('UNSOLD_ROUND');
      expect(await fx.currentLot(a.roomId)).toMatchObject({ isReintroduced: true, basePrice: 0.5 });
      expect(await passUnsold(a.roomId)).toBe('AUCTION_COMPLETED');
      const ev = await prisma.auctionEvent.findFirstOrThrow({ where: { roomId: a.roomId, type: AuctionEventType.AUCTION_COMPLETED } });
      expect((ev.details as any).leftoversStoppedSelling).toBe(true);
    },
    60_000
  );

  it('once the auction has ended on its own, the admin cannot reopen it to re-offer the leftovers', async () => {
    const a = await singlePlayerAuction(AuctionMode.RUSH, 0.5);
    expect(await passUnsold(a.roomId)).toBe('UNSOLD_ROUND');
    expect(await passUnsold(a.roomId)).toBe('AUCTION_COMPLETED');
    const rounds = await prisma.auctionRound.count({ where: { roomId: a.roomId } });

    const res = await resumeUnsoldRoute(
      new NextRequest(`http://localhost/api/rooms/${a.code}/auction/resume-unsold`, {
        method: 'POST',
        headers: { cookie: `arena_token=${tokens.get(a.adminId)}` },
      }),
      { params: { code: a.code } }
    );
    stopLotTimer(a.roomId);
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error).toMatch(/cannot be reopened/);
    expect(await prisma.auctionRound.count({ where: { roomId: a.roomId } })).toBe(rounds);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: a.roomId } })).status).toBe(RoomStatus.TRADING);
  }, 60_000);
});

describe('the auction ends on its own once no team can afford any player left', () => {
  it('auction-mode room: every team short of the minimum price ends it mid-round, and the players never presented stay unsold', async () => {
    const arena = await fx.setupArena({ auctionMode: AuctionMode.RUSH });
    expect(await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: LotStatus.UPCOMING } })).toBeGreaterThan(0);
    // Re-offers get cheaper down to $0.5M, and no team has that much.
    await prisma.team.updateMany({ where: { roomId: arena.roomId }, data: { purse: 0.4 } });

    expect(await passUnsold(arena.roomId)).toBe('AUCTION_COMPLETED');

    const ev = await prisma.auctionEvent.findFirstOrThrow({ where: { roomId: arena.roomId, type: AuctionEventType.AUCTION_COMPLETED } });
    expect((ev.details as any).noTeamCanAfford).toBe(true);
    expect(
      await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: { in: [LotStatus.UPCOMING, LotStatus.IN_AUCTION] } } })
    ).toBe(0);
    const snap = await getAuctionSnapshot(arena.roomId, arena.adminId);
    expect(snap!.auctionStatus).toBe('AUCTION_COMPLETED');
    expect(snap!.roomStatus).toBe(RoomStatus.TRADING);
    expect(snap!.endedBecauseNoTeamCanAfford).toBe(true);
  }, 60_000);

  it('auction-mode room: one team able to pay the minimum price keeps it going, until its squad is full', async () => {
    const arena = await fx.setupArena({ auctionMode: AuctionMode.RUSH });
    await prisma.team.update({ where: { id: arena.bidderA.teamId }, data: { purse: 0 } });
    await prisma.team.update({ where: { id: arena.bidderB.teamId }, data: { purse: 0.5 } });
    expect(await passUnsold(arena.roomId)).toBe('NEXT_LOT');

    // Team B reaches the maximum squad size: nobody can buy, whatever money is left.
    const { maxPlayers } = await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    const outsidePool = await prisma.player.findMany({
      where: { id: { notIn: Array.from(await poolIds(arena.roomId)) } },
      orderBy: { id: 'asc' },
      take: maxPlayers,
    });
    await giveSquad(arena.bidderB.teamId, outsidePool);
    expect(await passUnsold(arena.roomId)).toBe('AUCTION_COMPLETED');
  }, 60_000);

  it("legacy room: prices never drop, so it ends once no team has the cheapest player's own price", async () => {
    const short = await singlePlayerAuction(null, 3);
    await prisma.team.updateMany({ where: { roomId: short.roomId }, data: { purse: 2.5 } });
    expect(await passUnsold(short.roomId)).toBe('AUCTION_COMPLETED');

    const exact = await singlePlayerAuction(null, 3);
    const [first] = await prisma.team.findMany({ where: { roomId: exact.roomId }, orderBy: { id: 'asc' } });
    await prisma.team.updateMany({ where: { roomId: exact.roomId }, data: { purse: 2.5 } });
    await prisma.team.update({ where: { id: first.id }, data: { purse: 3 } });
    expect(await passUnsold(exact.roomId)).toBe('UNSOLD_ROUND');
  }, 60_000);
});
