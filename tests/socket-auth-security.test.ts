import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { io as ClientSocket, Socket as ClientSocketType } from 'socket.io-client';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../src/lib/prisma';
import { generateSessionToken, getJwtSecret, AuthConfigurationError, assertAuthConfiguration } from '../src/lib/auth';
import { registerUser, logoutUser, getCurrentUser } from '../src/modules/auth/service';
import { createRoom, joinRoomByCode } from '../src/modules/rooms/service';
import { getOrCreateConversation } from '../src/modules/messaging/direct-message.service';
import { initSocketServer } from '../src/server/socket';
import { sweepInactiveSocketSessions } from '../src/server/socket/socket-auth';
import { POST as logoutRoute } from '../src/app/api/auth/logout/route';
import { RoomVisibility } from '@prisma/client';

/**
 * Regression tests for:
 *  - Socket JWT impersonation / missing session validation (P0 C3)
 *  - Unauthorized private user-channel access (P0 C1)
 * Runs only against the guarded fuboauc_test database.
 */

const WAIT = 600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type U = { id: string; token: string; username: string };

describe('Socket authentication & private channel authorization', () => {
  let httpServer: HttpServer;
  let io: SocketIOServer;
  let port: number;

  let admin: U;
  let userA: U;
  let userB: U;
  let userC: U; // not in the A–B conversation, not a room member
  let roomId: string;
  let conversationAB: string;
  const openSockets: ClientSocketType[] = [];
  const createdUserIds: string[] = [];

  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const rawClient = (auth?: Record<string, unknown>, extraHeaders?: Record<string, string>) => {
    const s = ClientSocket(`http://localhost:${port}`, {
      path: '/api/socket',
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth,
      extraHeaders,
    });
    openSockets.push(s);
    return s;
  };

  /** Resolves 'connected' or the connect_error message. */
  const tryConnect = (auth?: Record<string, unknown>, extraHeaders?: Record<string, string>) =>
    new Promise<{ socket: ClientSocketType; result: 'connected' | string }>((resolve) => {
      const s = rawClient(auth, extraHeaders);
      s.on('connect', () => resolve({ socket: s, result: 'connected' }));
      s.on('connect_error', (err) => resolve({ socket: s, result: err.message }));
    });

  const connectAs = async (u: U) => {
    const { socket, result } = await tryConnect({ token: u.token });
    expect(result).toBe('connected');
    return socket;
  };

  const waitFor = <T = any>(s: ClientSocketType, event: string, ms = 2000) =>
    new Promise<T | null>((resolve) => {
      const t = setTimeout(() => {
        s.off(event, h);
        resolve(null);
      }, ms);
      const h = (d: T) => {
        clearTimeout(t);
        s.off(event, h);
        resolve(d);
      };
      s.on(event, h);
    });

  const collect = (s: ClientSocketType, event: string) => {
    const got: any[] = [];
    s.on(event, (d: any) => got.push(d));
    return got;
  };

  const newUser = async (prefix: string): Promise<U> => {
    const res = await registerUser({
      email: `${prefix}_${stamp}@sockauth.test`,
      username: `${prefix}${stamp}`.slice(0, 20),
      password: 'Password123!',
    });
    createdUserIds.push(res.user.id);
    return { id: res.user.id, token: res.token, username: res.user.username };
  };

  beforeAll(async () => {
    httpServer = createServer();
    io = initSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        const addr = httpServer.address();
        port = typeof addr === 'object' && addr ? addr.port : 4199;
        resolve();
      });
    });

    admin = await newUser('sa_adm');
    userA = await newUser('sa_a');
    userB = await newUser('sa_b');
    userC = await newUser('sa_c');

    const room = await createRoom(admin.id, {
      name: 'Socket Auth Arena',
      visibility: RoomVisibility.PRIVATE,
    } as any);
    roomId = room.id;
    await joinRoomByCode(userA.id, room.code);
    await joinRoomByCode(userB.id, room.code);

    await ensureConversation();
    expect(conversationAB).toBeTruthy();
  });

  /**
   * (Re)establishes the A–B conversation. Other test files (chat-messaging.test.ts)
   * run a global deleteMany on conversations in parallel, so DM tests re-create
   * their fixture immediately before use instead of relying on beforeAll state.
   */
  async function ensureConversation() {
    const conv: any = await getOrCreateConversation(userA.id, userB.id);
    conversationAB = conv.id ?? conv.conversation?.id;
  }

  afterAll(async () => {
    for (const s of openSockets) s.disconnect();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    httpServer.close();

    const convs = await prisma.directConversation.findMany({
      where: { OR: [{ user1Id: { in: createdUserIds } }, { user2Id: { in: createdUserIds } }] },
      select: { id: true },
    });
    const convIds = convs.map((c) => c.id);
    await prisma.directMessage.deleteMany({ where: { conversationId: { in: convIds } } });
    await prisma.directConversation.deleteMany({ where: { id: { in: convIds } } });
    // roomId stays unset if setup failed first; an undefined id would delete every room.
    if (roomId) {
      await prisma.roomMessage.deleteMany({ where: { roomId } });
      await prisma.roomMembership.deleteMany({ where: { roomId } });
      await prisma.roomSettings.deleteMany({ where: { roomId } });
      await prisma.room.deleteMany({ where: { id: roomId } });
    }
    await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  // ---------------------------------------------------------------------------
  describe('1. JWT secret configuration', () => {
    it('fails closed when JWT_SECRET is missing, too short, or a known published value', () => {
      const original = process.env.JWT_SECRET;
      try {
        delete process.env.JWT_SECRET;
        expect(() => getJwtSecret()).toThrow(AuthConfigurationError);

        process.env.JWT_SECRET = 'short-secret';
        expect(() => assertAuthConfiguration()).toThrow(/too short/);

        // The former hard-coded fallback and the .env.example placeholder are rejected.
        process.env.JWT_SECRET = ['super', 'secret', 'football', 'arena', 'jwt', 'token', 'key', '2026'].join('-');
        expect(() => getJwtSecret()).toThrow(/publicly known/);
        process.env.JWT_SECRET = ['replace', 'with', 'a', 'secure', 'jwt', 'secret', 'string'].join('-');
        expect(() => getJwtSecret()).toThrow(/publicly known/);
      } finally {
        process.env.JWT_SECRET = original;
      }
      expect(() => getJwtSecret()).not.toThrow();
    });

    it('error messages never contain the configured secret', () => {
      const original = process.env.JWT_SECRET!;
      try {
        process.env.JWT_SECRET = 'tiny';
        try {
          getJwtSecret();
        } catch (e: any) {
          expect(e.message).not.toContain('tiny');
        }
      } finally {
        process.env.JWT_SECRET = original;
      }
    });
  });

  // ---------------------------------------------------------------------------
  describe('2. Connection authentication', () => {
    it('rejects an unauthenticated socket (no token, no cookie)', async () => {
      const { result } = await tryConnect();
      expect(result).toMatch(/Unauthorized/);
    });

    it('rejects a malformed / invalid JWT', async () => {
      const { result } = await tryConnect({ token: 'not-a-jwt' });
      expect(result).toMatch(/Unauthorized/);
    });

    it('rejects a JWT signed with a different secret (forged token for a real user)', async () => {
      const forged = jwt.sign(
        { userId: userA.id, email: 'x', username: userA.username, role: 'ADMIN' },
        crypto.randomBytes(48).toString('hex'),
        { expiresIn: '1h' }
      );
      const { result } = await tryConnect({ token: forged });
      expect(result).toMatch(/Unauthorized/);
    });

    it('rejects an unsigned (alg: none) token', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const body = Buffer.from(JSON.stringify({ userId: admin.id })).toString('base64url');
      const { result } = await tryConnect({ token: `${header}.${body}.` });
      expect(result).toMatch(/Unauthorized/);
    });

    it('rejects an expired JWT even if a session row exists for it', async () => {
      const expired = jwt.sign(
        { userId: userA.id, email: 'a', username: userA.username, role: 'USER', jti: crypto.randomUUID() },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: -60 }
      );
      await prisma.session.create({
        data: { userId: userA.id, token: expired, expiresAt: new Date(Date.now() + 3600_000) },
      });
      const { result } = await tryConnect({ token: expired });
      expect(result).toMatch(/Unauthorized/);
    });

    it('rejects a validly signed JWT that has no session (forged with the real secret, or never issued)', async () => {
      const noSession = generateSessionToken({
        userId: admin.id,
        email: 'admin',
        username: admin.username,
        role: 'ADMIN',
      });
      const { result } = await tryConnect({ token: noSession });
      expect(result).toMatch(/Unauthorized/);
    });

    it('rejects a valid JWT whose session has expired', async () => {
      const token = generateSessionToken({ userId: userA.id, email: 'a', username: userA.username, role: 'USER' });
      await prisma.session.create({
        data: { userId: userA.id, token, expiresAt: new Date(Date.now() - 1000) },
      });
      const { result } = await tryConnect({ token });
      expect(result).toMatch(/Unauthorized/);
    });

    it("rejects a session row that belongs to a different user than the token's subject", async () => {
      const token = generateSessionToken({ userId: admin.id, email: 'x', username: admin.username, role: 'ADMIN' });
      await prisma.session.create({
        data: { userId: userA.id, token, expiresAt: new Date(Date.now() + 3600_000) },
      });
      const { result } = await tryConnect({ token });
      expect(result).toMatch(/Unauthorized/);
    });

    it('accepts a valid token with an active session (handshake auth)', async () => {
      const { result } = await tryConnect({ token: userA.token });
      expect(result).toBe('connected');
    });

    it('accepts the httpOnly arena_token cookie on the handshake (browser path)', async () => {
      const { result } = await tryConnect(undefined, { cookie: `arena_token=${userA.token}` });
      expect(result).toBe('connected');
    });
  });

  // ---------------------------------------------------------------------------
  describe('3. Session revocation', () => {
    it('a revoked session cannot use protected events and the socket is disconnected', async () => {
      const temp = await registerUser({
        email: `sa_rev_${stamp}@sockauth.test`,
        username: `sa_rev${stamp}`.slice(0, 20),
        password: 'Password123!',
      });
      createdUserIds.push(temp.user.id);
      await joinRoomByCode(temp.user.id, (await prisma.room.findUnique({ where: { id: roomId } }))!.code);

      const s = await connectAs({ id: temp.user.id, token: temp.token, username: temp.user.username });

      // Works while session is active
      s.emit('join_room', { roomId });
      expect(await waitFor(s, 'joined_room')).not.toBeNull();

      // Revoke (same path as logout) without telling the socket
      await logoutUser(temp.token);

      const authErr = waitFor<{ message: string }>(s, 'auth:error');
      const disconnected = waitFor(s, 'disconnect');
      const joined = waitFor(s, 'joined_room', 800);
      s.emit('join_room', { roomId });

      expect((await authErr)?.message).toMatch(/session has ended/i);
      expect(await disconnected).not.toBeNull();
      expect(await joined).toBeNull();

      // And it cannot reconnect with the revoked token
      const { result } = await tryConnect({ token: temp.token });
      expect(result).toMatch(/Unauthorized/);
    });

    it('logout route immediately disconnects live sockets for that session', async () => {
      const login = await registerUser({
        email: `sa_lo_${stamp}@sockauth.test`,
        username: `sa_lo${stamp}`.slice(0, 20),
        password: 'Password123!',
      });
      createdUserIds.push(login.user.id);
      const s = await connectAs({ id: login.user.id, token: login.token, username: login.user.username });
      const disconnected = waitFor(s, 'disconnect');

      const req = new NextRequest('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { cookie: `arena_token=${login.token}` },
      });
      const res = await logoutRoute(req);
      expect(res.status).toBe(200);

      expect(await disconnected).not.toBeNull();
      expect(await getCurrentUser(login.token)).toBeNull(); // HTTP auth also revoked
    });

    it('periodic sweep disconnects passive sockets whose sessions were removed', async () => {
      const temp = await registerUser({
        email: `sa_sw_${stamp}@sockauth.test`,
        username: `sa_sw${stamp}`.slice(0, 20),
        password: 'Password123!',
      });
      createdUserIds.push(temp.user.id);
      const s = await connectAs({ id: temp.user.id, token: temp.token, username: temp.user.username });
      const disconnected = waitFor(s, 'disconnect');

      await prisma.session.deleteMany({ where: { token: temp.token } });
      const n = await sweepInactiveSocketSessions(io);

      expect(n).toBeGreaterThanOrEqual(1);
      expect(await disconnected).not.toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  describe('4. Private user channels', () => {
    beforeEach(async () => {
      await ensureConversation();
    });

    it('an unauthenticated client cannot join any private channel or receive DMs', async () => {
      const { socket, result } = await tryConnect();
      expect(result).toMatch(/Unauthorized/);
      const leaked = collect(socket, 'dm:new-message');
      socket.emit('join_user', userA.id); // never delivered: socket is not connected

      const sB = await connectAs(userB);
      sB.emit('dm:send-message', { conversationId: conversationAB, content: 'hello A (unauth check)' });
      await sleep(WAIT);
      expect(leaked).toHaveLength(0);
    });

    it("user C cannot subscribe to user A's private channel and receives none of A's messages", async () => {
      const sC = await connectAs(userC);
      const cMessages = collect(sC, 'dm:new-message');
      const cUnread = collect(sC, 'dm:unread-updated');

      const denied = waitFor<{ message: string }>(sC, 'dm:error');
      sC.emit('join_user', userA.id);
      expect((await denied)?.message).toMatch(/only subscribe to your own/i);

      const sB = await connectAs(userB);
      sB.emit('dm:send-message', { conversationId: conversationAB, content: 'secret for A' });
      await sleep(WAIT);

      expect(cMessages).toHaveLength(0);
      expect(cUnread).toHaveLength(0);
      // C's server-side socket is not a member of A's private channel; it is only in its own.
      expect(io.sockets.adapter.rooms.get(`user:${userA.id}`)?.has(sC.id!) ?? false).toBe(false);
      expect(io.sockets.adapter.rooms.get(`user:${userC.id}`)?.has(sC.id!)).toBe(true);
    });

    it('user A is automatically subscribed to their own private channel and may re-join it explicitly', async () => {
      const sA = await connectAs(userA);
      const ok = waitFor(sA, 'dm:error', 500);
      sA.emit('join_user', userA.id); // own id: allowed, no error
      sA.emit('join_user'); // no payload: joins own channel
      expect(await ok).toBeNull();

      const received = waitFor<any>(sA, 'dm:new-message');
      const sB = await connectAs(userB);
      sB.emit('dm:send-message', { conversationId: conversationAB, content: 'ping A' });
      const msg = await received;
      expect(msg?.content).toBe('ping A');
    });
  });

  // ---------------------------------------------------------------------------
  describe('5. Direct messaging authorization and continuity', () => {
    beforeEach(async () => {
      await ensureConversation();
    });

    it('legitimate direct messaging works end to end and persists', async () => {
      const sA = await connectAs(userA);
      const sB = await connectAs(userB);

      const aGets = waitFor<any>(sA, 'dm:new-message');
      const bEcho = waitFor<any>(sB, 'dm:new-message');
      const aUnread = waitFor<any>(sA, 'dm:unread-updated');

      sB.emit('dm:send-message', { conversationId: conversationAB, content: 'legit hello' });

      const delivered = await aGets;
      expect(delivered?.content).toBe('legit hello');
      expect(delivered?.senderId).toBe(userB.id);
      expect((await bEcho)?.content).toBe('legit hello');
      expect(typeof (await aUnread)?.totalUnread).toBe('number');

      const stored = await prisma.directMessage.findFirst({
        where: { conversationId: conversationAB, content: 'legit hello' },
      });
      expect(stored?.senderId).toBe(userB.id);

      // Mark-read notifies the other participant
      const bRead = waitFor<any>(sB, 'dm:message-read');
      sA.emit('dm:mark-read', { conversationId: conversationAB });
      expect((await bRead)?.readerId).toBe(userA.id);
    });

    it('a non-participant cannot send into another pair\'s conversation', async () => {
      const sC = await connectAs(userC);
      const sA = await connectAs(userA);
      const aMessages = collect(sA, 'dm:new-message');

      const err = waitFor<{ message: string }>(sC, 'dm:error');
      sC.emit('dm:send-message', { conversationId: conversationAB, content: 'intrusion' });
      expect((await err)?.message).toMatch(/not an authorized participant/i);

      await sleep(WAIT);
      expect(aMessages).toHaveLength(0);
      expect(
        await prisma.directMessage.count({ where: { conversationId: conversationAB, content: 'intrusion' } })
      ).toBe(0);
    });

    it('payload identity is ignored: token/senderId fields cannot impersonate another user', async () => {
      const sC = await connectAs(userC);
      const err = waitFor<{ message: string }>(sC, 'dm:error');
      sC.emit('dm:send-message', {
        conversationId: conversationAB,
        content: 'impersonated',
        token: userB.token,
        senderId: userB.id,
        userId: userB.id,
      });
      expect((await err)?.message).toMatch(/not an authorized participant/i);
      expect(
        await prisma.directMessage.count({ where: { conversationId: conversationAB, content: 'impersonated' } })
      ).toBe(0);
    });

    it('dm:typing goes only to the real conversation partner (recipientId cannot be spoofed)', async () => {
      const sA = await connectAs(userA);
      const sB = await connectAs(userB);
      const sC = await connectAs(userC);
      const cTyping = collect(sC, 'dm:user-typing');

      const bTyping = waitFor<any>(sB, 'dm:user-typing');
      sA.emit('dm:typing', { conversationId: conversationAB, recipientId: userC.id, isTyping: true });
      const got = await bTyping;
      expect(got?.senderId).toBe(userA.id);

      // Non-participant typing into the conversation reaches nobody
      const aTyping = collect(sA, 'dm:user-typing');
      sC.emit('dm:typing', { conversationId: conversationAB, recipientId: userA.id, isTyping: true });
      await sleep(WAIT);
      expect(cTyping).toHaveLength(0);
      expect(aTyping).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe('6. Impersonation and privileged event authorization', () => {
    it('room chat messages are attributed to the authenticated user, not the payload', async () => {
      const sA = await connectAs(userA);
      const joined = waitFor(sA, 'chat:joined');
      sA.emit('chat:join-room', { roomId });
      expect(await joined).not.toBeNull();

      const msg = waitFor<any>(sA, 'chat:new-message');
      sA.emit('chat:send-message', {
        roomId,
        content: 'who am I',
        token: admin.token,
        userId: admin.id,
      });
      const m = await msg;
      expect(m).not.toBeNull();
      const stored = await prisma.roomMessage.findFirst({ where: { roomId, content: 'who am I' } });
      expect(stored?.userId).toBe(userA.id);
    });

    it('a member supplying the admin token in the payload is still treated as themselves', async () => {
      const sA = await connectAs(userA);
      const err = waitFor<{ message: string }>(sA, 'auction:error');
      sA.emit('auction:admin-pause', { roomId, token: admin.token });
      expect((await err)?.message).toMatch(/Only the room administrator/);
    });

    it.each([
      'auction:admin-start',
      'auction:admin-pause',
      'auction:admin-resume',
      'auction:admin-next-lot',
      'auction:admin-resume-unsold',
    ])('a normal member cannot execute %s', async (event) => {
      const sA = await connectAs(userA);
      const err = waitFor<{ message: string }>(sA, 'auction:error');
      sA.emit(event, { roomId });
      // Nobody starts the auction by hand, the admin included.
      expect((await err)?.message).toMatch(event === 'auction:admin-start' ? /cannot be started by hand/ : /Only the room administrator/);

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { auction: true } });
      expect(room?.status).toBe('WAITING');
      expect(room?.auction).toBeNull();
    });

    it('the real admin passes the socket admin check (reaches auction business rules)', async () => {
      const sAdmin = await connectAs(admin);
      const err = waitFor<{ message: string }>(sAdmin, 'auction:error');
      sAdmin.emit('auction:admin-pause', { roomId });
      const message = (await err)?.message || '';
      expect(message).not.toMatch(/Only the room administrator/);
      expect(message).toMatch(/Auction not found/);
    });

    it('a normal member cannot control the trading window', async () => {
      const sA = await connectAs(userA);
      const err = waitFor<{ message: string }>(sA, 'trade:error');
      sA.emit('trade:window-control', { roomId, action: 'open' });
      expect(await err).not.toBeNull();
      expect(await prisma.tradingWindow.findUnique({ where: { roomId } })).toBeNull();
    });

    it('non-members cannot read room auction state or join room-scoped channels', async () => {
      const sC = await connectAs(userC);

      const stateErr = waitFor<{ message: string }>(sC, 'auction:error');
      const leakedState = waitFor(sC, 'auction:state', 800);
      sC.emit('auction:request-state', { roomId });
      expect((await stateErr)?.message).toMatch(/not a registered participant/);
      expect(await leakedState).toBeNull();

      const roomErr = waitFor(sC, 'room:error');
      sC.emit('join_room', { roomId });
      expect(await roomErr).not.toBeNull();

      const chatErr = waitFor(sC, 'chat:error');
      sC.emit('chat:join-room', { roomId });
      expect(await chatErr).not.toBeNull();

      const tradeErr = waitFor(sC, 'trade:error');
      sC.emit('trade:join-room', { roomId });
      expect(await tradeErr).not.toBeNull();

      expect(io.sockets.adapter.rooms.get(`room:${roomId}`)?.has(sC.id!) ?? false).toBe(false);
      expect(io.sockets.adapter.rooms.get(`room_trading:${roomId}`)?.has(sC.id!) ?? false).toBe(false);
    });

    it('members can still join their room channels (legitimate workflow preserved)', async () => {
      const sA = await connectAs(userA);
      const joined = waitFor(sA, 'joined_room');
      sA.emit('join_room', { roomId });
      expect(await joined).not.toBeNull();

      const tradeJoined = waitFor(sA, 'trade:joined');
      sA.emit('trade:join-room', { roomId });
      expect(await tradeJoined).not.toBeNull();
    });
  });
});
