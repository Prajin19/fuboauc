import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import { NextRequest } from 'next/server';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../src/lib/prisma';
import {
  startAuction,
  pauseAuction,
  resumeAuction,
  finalizeCurrentLot,
  advanceAuction,
  AUCTION_STARTS_ON_ITS_OWN,
} from '../src/modules/auction/auction-state.service';
import { initSocketServer } from '../src/server/socket';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { POST as startRoute } from '../src/app/api/rooms/[code]/auction/start/route';
import { AuctionStatus, LotStatus, RoundStatus } from '@prisma/client';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * H5 regression: startAuction must only ever start a READY auction once. It must never
 * restart round 1 or reactivate a lot (paused auctions continue via Resume). Test DB only.
 */
const fx = createAuctionFixture('sg');
const PAUSED_MESSAGE = /paused\. Use Resume/;

/** Complete, comparable picture of every auction row for a room. */
async function auctionState(roomId: string) {
  const [room, auction, rounds, lots, pool, purchases, squads, ledger, bids, events] = await Promise.all([
    prisma.room.findUniqueOrThrow({ where: { id: roomId }, select: { status: true } }),
    prisma.auction.findUniqueOrThrow({ where: { roomId } }),
    prisma.auctionRound.findMany({ where: { roomId }, orderBy: { roundNumber: 'asc' } }),
    prisma.auctionLot.findMany({ where: { roomId }, orderBy: [{ roundId: 'asc' }, { lotOrder: 'asc' }] }),
    prisma.roomAuctionPlayer.findMany({ where: { roomId }, orderBy: { playerId: 'asc' }, select: { playerId: true, status: true } }),
    prisma.playerPurchase.findMany({ where: { roomId }, orderBy: { playerId: 'asc' } }),
    prisma.squad.findMany({ where: { team: { roomId } }, orderBy: { playerId: 'asc' } }),
    prisma.teamPurseTransaction.findMany({ where: { roomId }, orderBy: { createdAt: 'asc' } }),
    prisma.bid.count({ where: { lot: { roomId } } }),
    prisma.auctionEvent.count({ where: { roomId } }),
  ]);
  const teams = await prisma.team.findMany({ where: { roomId }, orderBy: { id: 'asc' }, select: { id: true, purse: true } });
  return JSON.parse(
    JSON.stringify({ room, auction, rounds, lots, pool, purchases, squads, ledger, bids, events, teams })
  );
}

/** Lot 1 sold to team A, lot 2 live with a bid from team B. */
async function arenaWithSaleAndLiveBid(options: Parameters<typeof fx.setupArena>[0] = {}) {
  const arena = await fx.setupArena(options);
  const { lot: lot1 } = await fx.bidOpening(arena, 'A');
  await finalizeCurrentLot(arena.roomId);
  await advanceAuction(arena.roomId);
  const { lot: lot2 } = await fx.bidOpening(arena, 'B');
  return { arena, lot1, lot2 };
}

describe('H5 — startAuction cannot restart an existing or paused auction', () => {
  let httpServer: HttpServer;
  let io: SocketIOServer;
  let port: number;
  const sockets: ClientSocketType[] = [];

  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');

    httpServer = createServer();
    io = initSocketServer(httpServer);
    await new Promise<void>((resolve) =>
      httpServer.listen(0, () => {
        const addr = httpServer.address();
        port = typeof addr === 'object' && addr ? addr.port : 4299;
        resolve();
      })
    );
  });

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    for (const r of fx.roomIds) stopLotTimer(r);
    await new Promise<void>((resolve) => io.close(() => resolve()));
    httpServer.close();
    await fx.cleanup();
  });

  it('1. start while paused is rejected and changes no data', async () => {
    const { arena } = await arenaWithSaleAndLiveBid();
    await pauseAuction(arena.roomId, arena.adminId);
    const before = await auctionState(arena.roomId);

    await expect(startAuction(arena.roomId, arena.adminId)).rejects.toThrow(PAUSED_MESSAGE);

    expect(await auctionState(arena.roomId)).toEqual(before);
  });

  it('2a. start after a sale (auction between lots) is rejected; SOLD lot and purchase intact', async () => {
    const arena = await fx.setupArena();
    const { lot, price, teamId } = await fx.bidOpening(arena, 'A');
    await finalizeCurrentLot(arena.roomId); // auction is now LOT_SOLD
    const before = await auctionState(arena.roomId);

    await expect(startAuction(arena.roomId, arena.adminId)).rejects.toThrow(/Cannot start auction from state: LOT_SOLD/);

    expect(await auctionState(arena.roomId)).toEqual(before);
    const sold = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(sold.status).toBe(LotStatus.SOLD);
    expect(sold.soldToTeamId).toBe(teamId);
    const purchase = await prisma.playerPurchase.findUniqueOrThrow({
      where: { roomId_playerId: { roomId: arena.roomId, playerId: lot.playerId } },
    });
    expect(purchase).toMatchObject({ teamId, price });
  });

  it('2b. start after a sale while a later lot is live is a no-op (idempotent), never a restart', async () => {
    const { arena, lot1, lot2 } = await arenaWithSaleAndLiveBid();
    const before = await auctionState(arena.roomId);

    const result = await startAuction(arena.roomId, arena.adminId);
    expect(result.alreadyStarted).toBe(true);
    expect(result.lot?.id).toBe(lot2.id);

    expect(await auctionState(arena.roomId)).toEqual(before);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot1.id } })).status).toBe(LotStatus.SOLD);
  });

  it('2c. a READY flag on an auction whose lots were already presented is refused (no lot reactivated)', async () => {
    const { arena, lot1 } = await arenaWithSaleAndLiveBid();
    // Simulate an inconsistent auction row claiming READY after lots were presented.
    await prisma.auction.update({ where: { roomId: arena.roomId }, data: { status: AuctionStatus.READY } });
    const before = await auctionState(arena.roomId);

    await expect(startAuction(arena.roomId, arena.adminId)).rejects.toThrow(/already started|already been presented/);

    expect(await auctionState(arena.roomId)).toEqual(before);
    expect((await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot1.id } })).status).toBe(LotStatus.SOLD);
  });

  it('3. a normal READY start still works, and simultaneous starts start exactly once', async () => {
    const arena = await fx.setupArena({ start: false });
    expect((await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } })).status).toBe(AuctionStatus.READY);

    const results = await Promise.all(Array.from({ length: 4 }, () => startAuction(arena.roomId, arena.adminId)));
    expect(results.filter((r) => !r.alreadyStarted)).toHaveLength(1);
    expect(results.filter((r) => r.alreadyStarted)).toHaveLength(3);

    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(auction.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(auction.currentRoundNumber).toBe(1);
    const round1 = await prisma.auctionRound.findFirstOrThrow({
      where: { roomId: arena.roomId, roundNumber: 1 },
      include: { lots: { orderBy: { lotOrder: 'asc' } } },
    });
    expect(round1.status).toBe(RoundStatus.ACTIVE);
    expect(round1.lots[0].id).toBe(auction.currentLotId);
    expect(round1.lots[0].status).toBe(LotStatus.IN_AUCTION);
    expect(await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: LotStatus.IN_AUCTION } })).toBe(1);
    expect(await prisma.auctionEvent.count({ where: { roomId: arena.roomId, type: 'AUCTION_STARTED' } })).toBe(1);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).status).toBe('AUCTION_ACTIVE');
  });

  it('4. pause then Resume continues the same lot with its remaining time; earlier lots untouched', async () => {
    const { arena, lot1, lot2 } = await arenaWithSaleAndLiveBid();
    const deadline = new Date(Date.now() + 20_000);
    await prisma.auctionLot.update({ where: { id: lot2.id }, data: { timerEndsAt: deadline } });
    await prisma.auction.update({ where: { roomId: arena.roomId }, data: { timerEndsAt: deadline } });

    const paused = await pauseAuction(arena.roomId, arena.adminId);
    expect(paused.remainingSeconds).toBeGreaterThanOrEqual(19);
    expect(paused.remainingSeconds).toBeLessThanOrEqual(20);

    const resumedAt = Date.now();
    const resumed = await resumeAuction(arena.roomId, arena.adminId);
    expect(resumed.status).toBe(AuctionStatus.LOT_ACTIVE);
    expect(resumed.currentLotId).toBe(lot2.id);

    const live = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot2.id } });
    expect(live.status).toBe(LotStatus.IN_AUCTION);
    expect(live.currentWinningTeamId).toBe(arena.bidderB.teamId);
    const remainingMs = live.timerEndsAt!.getTime() - resumedAt;
    expect(remainingMs).toBeGreaterThan((paused.remainingSeconds! - 1) * 1000);
    expect(remainingMs).toBeLessThanOrEqual(paused.remainingSeconds! * 1000 + 1000);

    const first = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot1.id } });
    expect(first.status).toBe(LotStatus.SOLD);
    expect(await prisma.auctionLot.count({ where: { roomId: arena.roomId, status: LotStatus.IN_AUCTION } })).toBe(1);
  });

  it('5. legacy room (auctionMode = null): start while paused is rejected and changes no data', async () => {
    const { arena } = await arenaWithSaleAndLiveBid({ auctionMode: null });
    const settings = await prisma.roomSettings.findUniqueOrThrow({ where: { roomId: arena.roomId } });
    expect(settings.auctionMode).toBeNull();

    await pauseAuction(arena.roomId, arena.adminId);
    const before = await auctionState(arena.roomId);

    await expect(startAuction(arena.roomId, arena.adminId)).rejects.toThrow(PAUSED_MESSAGE);

    expect(await auctionState(arena.roomId)).toEqual(before);
  });

  it('6a. REST POST /auction/start is refused (403) and changes no data', async () => {
    const { arena } = await arenaWithSaleAndLiveBid();
    await pauseAuction(arena.roomId, arena.adminId);
    const room = await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } });
    const before = await auctionState(arena.roomId);

    const req = new NextRequest(`http://localhost/api/rooms/${room.code}/auction/start`, {
      method: 'POST',
      headers: { cookie: `arena_token=${arena.adminToken}` },
    });
    const res = await startRoute(req);
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.success).toBe(false);
    expect(body.error).toBe(AUCTION_STARTS_ON_ITS_OWN);
    expect(await auctionState(arena.roomId)).toEqual(before);
  });

  it('6b. socket auction:admin-start is refused with auction:error and changes no data', async () => {
    const { arena } = await arenaWithSaleAndLiveBid();
    await pauseAuction(arena.roomId, arena.adminId);
    const before = await auctionState(arena.roomId);

    const client = ClientSocket(`http://localhost:${port}`, {
      path: '/api/socket',
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth: { token: arena.adminToken },
    });
    sockets.push(client);
    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => resolve());
      client.on('connect_error', reject);
    });

    const started: unknown[] = [];
    client.on('auction:started', (d) => started.push(d));
    const error = new Promise<{ message: string }>((resolve) => client.once('auction:error', resolve));
    client.emit('auction:admin-start', { roomId: arena.roomId });

    expect((await error).message).toBe(AUCTION_STARTS_ON_ITS_OWN);
    await new Promise((r) => setTimeout(r, 200));
    expect(started).toHaveLength(0);
    expect(await auctionState(arena.roomId)).toEqual(before);
  });
});
