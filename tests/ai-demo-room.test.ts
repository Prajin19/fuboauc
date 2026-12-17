import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AuctionStatus, LotStatus, RoomStatus, RoomVisibility } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { loginUser, registerUser } from '../src/modules/auth/service';
import { joinRoomByCode } from '../src/modules/rooms/service';
import { getUserDashboard } from '../src/modules/users/service';
import { searchUsers } from '../src/modules/messaging/user-search.service';
import { advanceRoomPhase } from '../src/modules/rooms/room-phase.service';
import { endAuction, startAuction } from '../src/modules/auction/auction-state.service';
import { createDemoRoom, deleteDemoRooms, getDemoResults, getDemoTeams } from '../src/modules/demo/demo.service';
import { setAuctionLifecycleHooks, stopLotTimer } from '../src/server/socket/auction-timer';
import { castAuctionVote, evaluateAuctionVotes, onBidPlaced } from '../src/server/socket/auction-votes';
import { placeBid } from '../src/modules/auction/bidding.service';
import { OPENING_WINDOW_MS } from '../src/modules/demo/ai-personalities';
import { markTestFileExclusive } from './setup/db-file-lock-flag';
import {
  closeDemoRoom,
  demoOnAuctionCompleted,
  demoOnBidPlaced,
  demoOnLotChanged,
  demoOnLotClosed,
  getDemoFeed,
} from '../src/server/socket/demo-driver';

/**
 * Practice auctions against AI teams on the test database: the room and its AI teams, the AI
 * driver bidding through the real engine (no lot timer: the AI teams' own votes close the
 * player), what keeps practice rooms and bot users out of sight, the room finishing with its
 * auction, and the final standings. Every row this file creates is removed by id afterwards
 * (the shared bot users stay, like the player catalog).
 *
 * Runs alone: a test file that boots the socket server meanwhile would recover this file's live
 * auction on boot and run its own lot timer and AI driver for it in its own process.
 */
markTestFileExclusive();

/** A Socket.IO stand-in: emits are recorded; only the given users are connected (to every channel). */
function fakeIo(online: string[] = []) {
  const emitted: Array<{ event: string; payload: any }> = [];
  const target: any = {
    emit: (event: string, payload: any) => {
      emitted.push({ event, payload });
      return true;
    },
  };
  target.to = () => target;
  const io: any = {
    to: () => target,
    in: () => ({ fetchSockets: async () => online.map((userId) => ({ data: { auth: { userId } } })), socketsLeave: () => undefined }),
    emitted,
  };
  return io;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('AI demo: practice auction rooms', () => {
  const stamp = `${Date.now()}`.slice(-7);
  const userIds: string[] = [];
  const rooms: Array<{ id: string; code: string }> = [];
  const io = fakeIo();
  let ownerId: string;
  let otherId: string;
  let thirdId: string;

  beforeAll(async () => {
    for (const tag of ['own', 'oth', 'thr']) {
      const res = await registerUser({
        email: `demo_${tag}_${stamp}@fixture.test`,
        username: `demo${tag}${stamp}`,
        password: 'Password123!',
      });
      userIds.push(res.user.id);
    }
    [ownerId, otherId, thirdId] = userIds;
    // The driver hears of bids and closed players as it does in the server.
    setAuctionLifecycleHooks({
      onLotChanged: (srv, roomId) => demoOnLotChanged(srv, roomId),
      onBidPlaced: (srv, roomId, lotId, teamId, amount) => demoOnBidPlaced(srv, roomId, lotId, teamId, amount),
      onLotClosed: (srv, roomId, result) => demoOnLotClosed(srv, roomId, result),
    });
  }, 60_000);

  afterAll(async () => {
    for (const r of rooms) {
      stopLotTimer(r.id);
      closeDemoRoom(io, r.id, r.code);
    }
    // A closed player's next lot follows 3.5s later: let it pass before the rooms go.
    await sleep(4000);
    for (const r of rooms) stopLotTimer(r.id);
    const ids = rooms.map((r) => r.id);
    if (ids.length) await prisma.room.deleteMany({ where: { id: { in: ids } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }, 60_000);

  it('creates a private practice room with the person and the AI teams, each with the budget', async () => {
    const room = await createDemoRoom(ownerId, { aiTeams: 3, budget: 1000, teamName: 'Practice United' });
    rooms.push(room);
    const saved = await prisma.room.findUniqueOrThrow({
      where: { id: room.id },
      include: { settings: true, teams: { include: { captain: true, members: true } } },
    });
    expect(saved.isDemo).toBe(true);
    expect(saved.visibility).toBe(RoomVisibility.PRIVATE);
    expect(saved.status).toBe(RoomStatus.AUCTION_READY);
    expect(saved.settings).toMatchObject({ auctionMode: 'RUSH', initialPurse: 1000, minPlayers: 11, maxPlayers: 18 });
    expect(saved.teams).toHaveLength(4);
    const mine = saved.teams.filter((t) => t.captainId === ownerId);
    expect(mine).toHaveLength(1);
    expect(mine[0].aiPersonality).toBeNull();
    const ai = saved.teams.filter((t) => t.captainId !== ownerId);
    expect(new Set(ai.map((t) => t.aiPersonality)).size).toBe(3);
    for (const t of ai) {
      expect(t.captain.isBot).toBe(true);
      expect(t.captain.username).toMatch(/^ai-manager-\d$/);
      expect(t.members.map((m) => m.userId)).toEqual([t.captainId]);
      expect(t.purse).toBe(1000);
    }
    const info = await getDemoTeams(room.id, ownerId);
    expect(info.filter((t) => t.isYou).map((t) => t.name)).toEqual(['Practice United']);
    expect(info.filter((t) => !t.isYou).every((t) => t.personalityLabel && t.personalityBlurb)).toBe(true);
  });

  it('the AI teams count as present and bid through the engine, and close the player themselves', async () => {
    const room = rooms[0];
    await startAuction(room.id, ownerId);
    const status = await evaluateAuctionVotes(io, room.id);
    // Nobody is connected, yet the three AI teams are there to vote.
    expect(status?.connectedTeams).toBe(3);

    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: room.id } });
    const lotId = auction.currentLotId!;
    await demoOnLotChanged(io, room.id);

    // The first player: nobody opens him until the person's page is up (10s at most; nobody comes).
    let lot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } });
    for (let i = 0; i < 150 && lot.status === LotStatus.IN_AUCTION; i++) {
      await sleep(500);
      lot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } });
    }
    expect([LotStatus.SOLD, LotStatus.UNSOLD]).toContain(lot.status);

    const aiTeamIds = new Set(
      (await prisma.team.findMany({ where: { roomId: room.id, aiPersonality: { not: null } }, select: { id: true } })).map((t) => t.id)
    );
    const bids = await prisma.bid.findMany({ where: { lotId }, orderBy: { timestamp: 'asc' } });
    for (let i = 0; i < bids.length; i++) {
      expect(aiTeamIds.has(bids[i].teamId)).toBe(true);
      expect(bids[i].amount).toBeGreaterThanOrEqual(lot.basePrice);
      if (i > 0) expect(bids[i].amount).toBeGreaterThan(bids[i - 1].amount);
    }
    if (lot.status === LotStatus.SOLD) {
      expect(aiTeamIds.has(lot.soldToTeamId!)).toBe(true);
      const winner = await prisma.team.findUniqueOrThrow({ where: { id: lot.soldToTeamId! } });
      expect(winner.purse).toBeCloseTo(1000 - lot.soldPrice!, 5);
    }

    // A sale is announced at once; a player every team skipped goes in the feed as the next opens.
    const name = getDemoFeed(room.id)[0]?.playerName;
    expect(getDemoFeed(room.id)[0]).toMatchObject({ kind: 'lot' });
    const closing = async () => {
      for (let i = 0; i < 40; i++) {
        const entry = getDemoFeed(room.id).find((e) => (e.kind === 'sold' || e.kind === 'unsold') && e.playerName === name);
        if (entry) return entry;
        await sleep(250);
      }
      return null;
    };
    expect((await closing())?.kind).toBe(lot.status === LotStatus.SOLD ? 'sold' : 'unsold');
    const feed = getDemoFeed(room.id);
    expect(feed.filter((e) => e.kind === 'bid' && e.playerName === name)).toHaveLength(bids.length);
    // Reasons, never ratings.
    expect(JSON.stringify(feed)).not.toMatch(/rating|overall/i);
    expect(io.emitted.some((e: any) => e.event === 'demo:feed')).toBe(true);
  }, 120_000);

  it('keeps practice rooms and AI managers out of sight', async () => {
    const room = rooms[0];
    await expect(joinRoomByCode(otherId, room.code)).rejects.toThrow('Invalid room invitation code');
    const dashboard = await getUserDashboard(ownerId);
    expect(JSON.stringify(dashboard)).not.toContain(room.id);
    expect(JSON.stringify(dashboard)).not.toContain(room.code);
    const found = await searchUsers(otherId, 'ai-manager');
    expect(found).toHaveLength(0);
    await expect(loginUser({ identifier: 'ai-manager-1', password: 'anything' } as any)).rejects.toThrow();
  });

  it('reuses the same AI managers in every practice room', async () => {
    const second = await createDemoRoom(otherId, { aiTeams: 2, budget: 100, teamName: 'Other Practice' });
    rooms.push(second);
    const captains = async (roomId: string) =>
      (await prisma.team.findMany({ where: { roomId, aiPersonality: { not: null } }, select: { captainId: true } })).map(
        (t) => t.captainId
      );
    const first = new Set(await captains(rooms[0].id));
    const again = await captains(second.id);
    expect(again).toHaveLength(2);
    expect(again.every((id) => first.has(id))).toBe(true);
  });

  it('finishes with its auction (no trading or tournament) and ranks the squads', async () => {
    const room = rooms[1];
    await startAuction(room.id, otherId);
    stopLotTimer(room.id);
    await endAuction(room.id, otherId, 'ADMIN');
    expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).status).toBe(RoomStatus.TRADING);

    const { state, entered } = await advanceRoomPhase(room.id);
    expect(entered).toEqual(['DONE']);
    expect(state.phase).toBe('DONE');
    expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).status).toBe(RoomStatus.COMPLETED);
    expect(await prisma.tradingWindow.findUnique({ where: { roomId: room.id } })).toBeNull();
    // Once is enough.
    expect((await advanceRoomPhase(room.id)).entered).toEqual([]);
    // The feed says so once, however often the results are read.
    await demoOnAuctionCompleted(io, room.id);
    await demoOnAuctionCompleted(io, room.id);
    expect(getDemoFeed(room.id).filter((e) => e.kind === 'info' && /auction is over/.test(e.text))).toHaveLength(1);

    // Standings from the first room (one player may have been sold there).
    const results = await getDemoResults(rooms[0].id, ownerId);
    expect(results).toHaveLength(4);
    expect(results.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    // The strength behind the ranking is never sent (it would give player ratings away).
    for (const r of results) expect('score' in r).toBe(false);
    expect(results.filter((r) => r.isYou)).toHaveLength(1);
    for (const r of results) expect(r.eleven).toHaveLength(11);
    expect(JSON.stringify(results)).not.toMatch(/rating|overall/i);
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: room.id } });
    expect(auction.status).toBe(AuctionStatus.AUCTION_COMPLETED);
  }, 60_000);

  it('a new practice auction replaces the old one', async () => {
    const ids = await deleteDemoRooms(otherId);
    expect(ids).toEqual([rooms[1].id]);
    expect(await prisma.room.findUnique({ where: { id: rooms[1].id } })).toBeNull();
    expect(await prisma.team.count({ where: { roomId: rooms[1].id } })).toBe(0);
  });

  it('leaves the opening bid to the person on the auction page', async () => {
    const room = await createDemoRoom(thirdId, { aiTeams: 3, budget: 1000, teamName: 'First Bidders' });
    rooms.push(room);
    const watching = fakeIo([thirdId]);
    await startAuction(room.id, thirdId);
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: room.id } });
    const lotId = auction.currentLotId!;
    await demoOnLotChanged(watching, room.id);

    // Well past every AI team's fastest reaction (at most 3s), nobody has bid.
    await sleep(OPENING_WINDOW_MS - 1500);
    expect(await prisma.bid.count({ where: { lotId } })).toBe(0);

    // The person opens at his price.
    const mine = await prisma.team.findFirstOrThrow({ where: { roomId: room.id, captainId: thirdId } });
    const lot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } });
    const opened = await placeBid({ roomId: room.id, lotId, teamId: mine.id, userId: thirdId, amount: lot.basePrice });
    expect(opened.currentWinningTeamId).toBe(mine.id);
    await onBidPlaced(watching, room.id, lotId, mine.id, lot.basePrice);
    const bids = await prisma.bid.findMany({ where: { lotId }, orderBy: { timestamp: 'asc' } });
    expect(bids[0]).toMatchObject({ teamId: mine.id, amount: lot.basePrice });
    stopLotTimer(room.id);
    closeDemoRoom(watching, room.id, room.code);
  }, 30_000);

  it('does not sell to the AI team holding the highest bid the moment the person passes', async () => {
    const room = await createDemoRoom(thirdId, { aiTeams: 3, budget: 1000, teamName: 'Second Thoughts' });
    rooms.push(room);
    const watching = fakeIo([thirdId]);
    await startAuction(room.id, thirdId);
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: room.id } });
    const lotId = auction.currentLotId!;
    const lot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } });
    const ai = await prisma.team.findMany({
      where: { roomId: room.id, aiPersonality: { not: null } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, captainId: true },
    });

    // An AI team bids; the other two drop out, and so does the person.
    await placeBid({ roomId: room.id, lotId, teamId: ai[0].id, userId: ai[0].captainId, amount: lot.basePrice });
    await onBidPlaced(watching, room.id, lotId, ai[0].id, lot.basePrice);
    await castAuctionVote(watching, room.id, ai[1].captainId, 'skip', true);
    await castAuctionVote(watching, room.id, ai[2].captainId, 'skip', true);
    const status = await castAuctionVote(watching, room.id, thirdId, 'skip', true);
    expect(status.skip.yes).toBe(status.skip.needed - 1); // everyone but the leader
    // Still open: the person can change their mind until the timer runs out.
    await sleep(500);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe(LotStatus.IN_AUCTION);

    // With the person gone from the page, the AI team gets him at once, as before.
    await evaluateAuctionVotes(fakeIo(), room.id);
    const sold = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId } });
    expect(sold.status).toBe(LotStatus.SOLD);
    expect(sold.soldToTeamId).toBe(ai[0].id);
    stopLotTimer(room.id);
  }, 30_000);
});
