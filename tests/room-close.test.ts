import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import { NextRequest } from 'next/server';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../src/lib/prisma';
import { initSocketServer } from '../src/server/socket';
import { isTimerActive, stopLotTimer } from '../src/server/socket/auction-timer';
import { DELETE as closeRoute } from '../src/app/api/rooms/[code]/route';
import { advanceAuction, finalizeCurrentLot } from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import { deleteRoom } from '../src/modules/rooms/service';
import { createAuctionFixture, Arena } from './setup/auction-fixture';

/**
 * Close Room: the room administrator deletes the room and everything in it; members on
 * its pages are told (`room:closed`) and removed from its channels. Test DB only.
 */
const fx = createAuctionFixture('rc');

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
      port = typeof addr === 'object' && addr ? addr.port : 4397;
      resolve();
    })
  );
}, 60_000);

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  for (const r of fx.roomIds) stopLotTimer(r);
  await new Promise<void>((resolve) => io.close(() => resolve()));
  httpServer.close();
  await fx.cleanup();
}, 60_000);

async function codeOf(roomId: string) {
  return (await prisma.room.findUniqueOrThrow({ where: { id: roomId }, select: { code: true } })).code;
}

function closeRequest(code: string, token?: string) {
  return closeRoute(
    new NextRequest(`http://localhost/api/rooms/${code}`, {
      method: 'DELETE',
      headers: token ? { cookie: `arena_token=${token}` } : {},
    }),
    { params: { code } }
  );
}

async function connect(token: string) {
  const client = ClientSocket(`http://localhost:${port}`, {
    path: '/api/socket',
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    auth: { token },
  });
  sockets.push(client);
  await new Promise<void>((resolve, reject) => {
    client.on('connect', () => resolve());
    client.on('connect_error', reject);
  });
  return client;
}

function once<T = any>(socket: ClientSocketType, event: string, ms = 15_000) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), ms);
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

/** Every kind of row the room owns, counted. */
async function roomRows(arena: Arena) {
  const roomId = arena.roomId;
  const teamIds = [arena.bidderA.teamId, arena.bidderB.teamId];
  const counts = await Promise.all([
    prisma.room.count({ where: { id: roomId } }),
    prisma.roomSettings.count({ where: { roomId } }),
    prisma.roomMembership.count({ where: { roomId } }),
    prisma.team.count({ where: { roomId } }),
    prisma.teamMember.count({ where: { teamId: { in: teamIds } } }),
    prisma.auction.count({ where: { roomId } }),
    prisma.auctionRound.count({ where: { roomId } }),
    prisma.auctionLot.count({ where: { roomId } }),
    prisma.bid.count({ where: { teamId: { in: teamIds } } }),
    prisma.playerPurchase.count({ where: { roomId } }),
    prisma.roomAuctionPlayer.count({ where: { roomId } }),
    prisma.squad.count({ where: { teamId: { in: teamIds } } }),
    prisma.teamPurseTransaction.count({ where: { roomId } }),
    prisma.auctionEvent.count({ where: { roomId } }),
    prisma.tradingWindow.count({ where: { roomId } }),
    prisma.roomMessage.count({ where: { roomId } }),
  ]);
  const names = ['room', 'settings', 'memberships', 'teams', 'teamMembers', 'auction', 'rounds', 'lots', 'bids',
    'purchases', 'pool', 'squads', 'purseLedger', 'auctionEvents', 'tradingWindow', 'chat'];
  return Object.fromEntries(names.map((n, i) => [n, counts[i]]));
}

describe('Close Room', () => {
  it('only the room administrator can close the room', async () => {
    const arena = await fx.setupArena();
    const code = await codeOf(arena.roomId);

    expect((await closeRequest(code)).status).toBe(401);
    const member = await closeRequest(code, arena.bidderA.token);
    expect(member.status).toBe(403);
    expect((await member.json()).success).toBe(false);
    expect((await closeRequest('ZZZZZZ', arena.adminToken)).status).toBe(404);
    expect(await prisma.room.count({ where: { id: arena.roomId } })).toBe(1);
    stopLotTimer(arena.roomId);
  });

  it('deletes the room and everything in it; members are told and leave its channels; users and players stay', async () => {
    const arena = await fx.setupArena();
    const code = await codeOf(arena.roomId);
    // A sale, a live lot with a bid, a trading window and a chat message.
    await fx.bidOpening(arena, 'A');
    await finalizeCurrentLot(arena.roomId);
    await advanceAuction(arena.roomId);
    await fx.bidOpening(arena, 'B');
    await prisma.tradingWindow.create({ data: { roomId: arena.roomId } });
    await prisma.roomMessage.create({ data: { roomId: arena.roomId, userId: arena.bidderA.userId, content: 'gg' } });

    const before = await roomRows(arena);
    for (const [name, count] of Object.entries(before)) expect(count, name).toBeGreaterThan(0);
    const playersBefore = await prisma.player.count();

    // A member is on the auction page (lot timer running) and in the lobby channel.
    const member = await connect(arena.bidderA.token);
    const state = once(member, 'auction:state');
    member.emit('auction:join', { roomId: arena.roomId });
    await state;
    const joined = once(member, 'joined_room');
    member.emit('join_room', arena.roomId);
    await joined;
    expect(isTimerActive(arena.roomId)).toBe(true);

    const closedEvent = once<{ roomId: string; roomCode: string }>(member, 'room:closed');
    const res = await closeRequest(code, arena.adminToken);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, roomId: arena.roomId });
    expect(await closedEvent).toEqual({ roomId: arena.roomId, roomCode: code });

    const after = await roomRows(arena);
    for (const [name, count] of Object.entries(after)) expect(count, name).toBe(0);
    expect(await prisma.user.count({ where: { id: { in: [arena.adminId, arena.bidderA.userId, arena.bidderB.userId] } } })).toBe(3);
    expect(await prisma.player.count()).toBe(playersBefore);

    expect(isTimerActive(arena.roomId)).toBe(false);
    expect(await io.in(`auction:${arena.roomId}`).fetchSockets()).toHaveLength(0);
    expect(await io.in(`room:${arena.roomId}`).fetchSockets()).toHaveLength(0);

    // Already gone.
    expect((await closeRequest(code, arena.adminToken)).status).toBe(404);
  }, 60_000);

  it('a bid landing at the same moment does not stop the room from being deleted completely', async () => {
    const arena = await fx.setupArena();
    const code = await codeOf(arena.roomId);
    const lot = await fx.currentLot(arena.roomId);

    const [bid, closed] = await Promise.allSettled([
      placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderA.teamId, userId: arena.bidderA.userId, amount: lot.basePrice }),
      deleteRoom(arena.adminId, code),
    ]);
    expect(closed.status).toBe('fulfilled');
    expect(['fulfilled', 'rejected']).toContain(bid.status);
    const after = await roomRows(arena);
    for (const [name, count] of Object.entries(after)) expect(count, name).toBe(0);
  }, 60_000);
});
