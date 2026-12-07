import { Server as SocketIOServer, Socket } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { verifySessionToken, AuthConfigurationError } from '@/lib/auth';

/**
 * Server-verified identity attached to every connected socket.
 * Derived ONLY from a valid JWT whose matching Session row is active.
 * Client payload fields (userId, token, ...) are never used for identity.
 */
export interface SocketAuthContext {
  userId: string;
  username: string;
  email: string;
  role: string;
  sessionId: string;
  sessionToken: string;
  sessionExpiresAt: Date;
  /** JWT expiry (ms since epoch). */
  tokenExpiresAt: number | null;
}

export const SOCKET_AUTH_ERROR = 'auth:error';
export const UNAUTHORIZED_MESSAGE = 'Unauthorized: a valid, active session is required.';

/**
 * Reads the session token from the handshake only:
 *  1. `auth.token` (explicit client auth), else
 *  2. the httpOnly `arena_token` cookie sent with the handshake.
 */
export function extractHandshakeToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.length > 0) return authToken;

  const cookieHeader = socket.handshake.headers.cookie;
  if (cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)arena_token=([^;]+)/);
    if (match) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
  }
  return null;
}

/**
 * Verifies JWT signature + expiry, then requires an active Session row for the
 * exact token that belongs to the same user. Returns null when not authenticated.
 */
export async function resolveSocketSession(token: string | null): Promise<SocketAuthContext | null> {
  if (!token) return null;

  const payload = verifySessionToken(token);
  if (!payload) return null;

  const session = await prisma.session.findUnique({
    where: { token },
    include: {
      user: { select: { id: true, username: true, email: true, role: true } },
    },
  });

  if (!session || !session.user) return null;
  if (session.userId !== payload.userId) return null;
  if (session.expiresAt.getTime() <= Date.now()) return null;

  return {
    userId: session.user.id,
    username: session.user.username,
    email: session.user.email,
    role: session.user.role,
    sessionId: session.id,
    sessionToken: token,
    sessionExpiresAt: session.expiresAt,
    tokenExpiresAt: typeof payload.exp === 'number' ? payload.exp * 1000 : null,
  };
}

/**
 * Re-checks that a connected socket's session is still active.
 * Used before every incoming event, so logout/revocation/expiry take effect immediately.
 */
export async function isSocketSessionActive(ctx: SocketAuthContext): Promise<boolean> {
  const now = Date.now();
  if (ctx.tokenExpiresAt !== null && ctx.tokenExpiresAt <= now) return false;
  if (ctx.sessionExpiresAt.getTime() <= now) return false;

  const session = await prisma.session.findUnique({
    where: { id: ctx.sessionId },
    select: { userId: true, token: true, expiresAt: true },
  });

  return Boolean(
    session &&
      session.userId === ctx.userId &&
      session.token === ctx.sessionToken &&
      session.expiresAt.getTime() > now
  );
}

/**
 * Returns the verified identity of a socket. Throws if the socket was not
 * authenticated (should be impossible once the connection middleware is installed).
 */
export function getSocketUser(socket: Socket): SocketAuthContext {
  const ctx = socket.data?.auth as SocketAuthContext | undefined;
  if (!ctx || !ctx.userId) {
    throw new Error(UNAUTHORIZED_MESSAGE);
  }
  return ctx;
}

function rejectAndDisconnect(socket: Socket, reason: string) {
  socket.emit(SOCKET_AUTH_ERROR, { message: reason });
  socket.disconnect(true);
}

/**
 * Connection middleware (io.use): rejects the handshake unless the socket
 * presents a valid JWT backed by an active Session.
 */
export async function socketAuthMiddleware(socket: Socket, next: (err?: Error) => void) {
  try {
    const ctx = await resolveSocketSession(extractHandshakeToken(socket));
    if (!ctx) {
      next(new Error(UNAUTHORIZED_MESSAGE));
      return;
    }
    socket.data.auth = ctx;
    next();
  } catch (err) {
    if (err instanceof AuthConfigurationError) {
      console.error('[SocketAuth] Authentication misconfigured; refusing socket connections.');
      next(new Error('Server authentication is not configured.'));
      return;
    }
    console.error('[SocketAuth] Handshake authentication failed:', (err as Error)?.message);
    next(new Error(UNAUTHORIZED_MESSAGE));
  }
}

/**
 * Per-event guard (socket.use): every incoming event re-validates the session.
 * If the session was revoked or expired, the event is dropped and the socket
 * is disconnected.
 */
export function registerSessionRevalidation(socket: Socket) {
  socket.on('error', () => {
    // Swallow middleware errors; the socket is already being disconnected.
  });

  socket.use(async (_packet, next) => {
    let active = false;
    try {
      const ctx = socket.data?.auth as SocketAuthContext | undefined;
      active = Boolean(ctx) && (await isSocketSessionActive(ctx!));
    } catch {
      active = false;
    }

    if (!active) {
      rejectAndDisconnect(socket, 'Your session has ended. Please sign in again.');
      return; // packet is not dispatched to any handler
    }
    next();
  });
}

/**
 * Immediately disconnects every socket authenticated with the given session token.
 * Called on logout so revocation does not wait for the next event or sweep.
 */
export function disconnectSocketsForSession(io: SocketIOServer, sessionToken: string): number {
  let count = 0;
  for (const socket of Array.from(io.of('/').sockets.values())) {
    const ctx = socket.data?.auth as SocketAuthContext | undefined;
    if (ctx && ctx.sessionToken === sessionToken) {
      rejectAndDisconnect(socket, 'You have been signed out.');
      count++;
    }
  }
  return count;
}

/**
 * Disconnects sockets whose sessions are no longer active (revoked or expired).
 * Covers passive listeners that never emit events. Returns the number disconnected.
 */
export async function sweepInactiveSocketSessions(io: SocketIOServer): Promise<number> {
  const sockets = Array.from(io.of('/').sockets.values());
  const sessionIds = Array.from(
    new Set(
      sockets
        .map((s) => (s.data?.auth as SocketAuthContext | undefined)?.sessionId)
        .filter((id): id is string => Boolean(id))
    )
  );

  const now = Date.now();
  const active = sessionIds.length
    ? await prisma.session.findMany({
        where: { id: { in: sessionIds }, expiresAt: { gt: new Date(now) } },
        select: { id: true },
      })
    : [];
  const activeIds = new Set(active.map((s) => s.id));

  let count = 0;
  for (const socket of sockets) {
    const ctx = socket.data?.auth as SocketAuthContext | undefined;
    const tokenExpired = ctx?.tokenExpiresAt !== null && ctx?.tokenExpiresAt !== undefined && ctx.tokenExpiresAt <= now;
    if (!ctx || !activeIds.has(ctx.sessionId) || tokenExpired) {
      rejectAndDisconnect(socket, 'Your session has ended. Please sign in again.');
      count++;
    }
  }
  return count;
}

export function startSessionSweep(io: SocketIOServer, intervalMs: number): NodeJS.Timeout {
  const timer = setInterval(() => {
    sweepInactiveSocketSessions(io).catch((err) => {
      console.error('[SocketAuth] Session sweep failed:', err?.message);
    });
  }, intervalMs);
  timer.unref?.();
  return timer;
}

/**
 * Authorization helpers for privileged socket events (identity always from getSocketUser).
 */
export async function isRoomMember(roomId: string, userId: string): Promise<boolean> {
  if (!roomId || typeof roomId !== 'string') return false;
  const membership = await prisma.roomMembership.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { id: true },
  });
  return Boolean(membership);
}

export async function isRoomAdmin(roomId: string, userId: string): Promise<boolean> {
  if (!roomId || typeof roomId !== 'string') return false;
  const room = await prisma.room.findUnique({ where: { id: roomId }, select: { adminId: true } });
  return Boolean(room && room.adminId === userId);
}
