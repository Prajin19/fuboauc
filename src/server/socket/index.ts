import { Server as NetServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { registerAuctionHandlers } from './auction.handler';
import { registerChatHandlers } from './chat.handler';
import { registerTradeHandlers } from './trade.handler';
import { registerTournamentHandlers } from './tournament.handler';
import { restoreActiveAuctions, setAuctionLifecycleHooks } from './auction-timer';
import { clearAuctionVotes, evaluateAuctionVotes, refreshLobby } from './auction-votes';
import { driveRoomPhase, restoreRoomPhases } from './phase-driver';
import { getRoomPhase } from '@/modules/rooms/room-phase.service';
import { noteArrival, recheckArrivalBarriers, type BarrierPhase } from './arrival-barrier';
import { demoOnAuctionCompleted, demoOnBidPlaced, demoOnLotChanged, demoOnLotClosed } from './demo-driver';
import { evaluateTradingVotes, noteLeftRoom } from './trading-votes';
import {
  socketAuthMiddleware,
  registerSessionRevalidation,
  getSocketUser,
  startSessionSweep,
} from './socket-auth';

const globalForSocket = globalThis as unknown as {
  __socketIO: SocketIOServer | undefined;
  __socketSessionSweep: NodeJS.Timeout | undefined;
};

/** How often connected sockets are re-checked for revoked/expired sessions. */
const SESSION_SWEEP_INTERVAL_MS = 30_000;

export function initSocketServer(httpServer: NetServer): SocketIOServer {
  if (globalForSocket.__socketIO) return globalForSocket.__socketIO;

  const io = new SocketIOServer(httpServer, {
    path: '/api/socket',
    cors: {
      // The app's public URL. Unset: any origin in development, none (same origin only) in production.
      origin: process.env.NEXT_PUBLIC_APP_URL || (process.env.NODE_ENV === 'production' ? false : '*'),
      methods: ['GET', 'POST'],
    },
  });

  globalForSocket.__socketIO = io;

  // 1. Handshake authentication: JWT signature/expiry + active Session row required.
  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    // 2. Every incoming event re-validates the session before any handler runs.
    registerSessionRevalidation(socket);

    // Register Phase 4 Live Auction event handlers
    registerAuctionHandlers(io!, socket);

    // Register Phase 6 Room Chat & Private Messaging event handlers
    registerChatHandlers(io!, socket);

    // Register Phase 7 Trading Window event handlers
    registerTradeHandlers(io!, socket);

    // Register Phase 8 Tournament & Match Simulation event handlers
    registerTournamentHandlers(io!, socket);

    // Join room channel for general notifications (membership verified server-side)
    socket.on('join_room', async (data: string | { roomId: string }) => {
      try {
        const roomId = typeof data === 'string' ? data : data?.roomId;
        if (!roomId || typeof roomId !== 'string') return;

        const user = getSocketUser(socket);

        const membership = await prisma.roomMembership.findUnique({
          where: {
            roomId_userId: { roomId, userId: user.userId },
          },
        });

        if (!membership) {
          socket.emit('room:error', { message: 'You are not a registered member of this room.' });
          return;
        }

        socket.join(`room:${roomId}`);
        socket.emit('joined_room', { roomId, timestamp: new Date().toISOString() });
        // Before the auction: the Ready count for this page, and the start countdown for a
        // room that filled up before it had one.
        void refreshLobby(io!, roomId);
        // During trading: this team is online for the Skip Trading votes.
        void evaluateTradingVotes(io!, roomId);
      } catch (err: any) {
        socket.emit('room:error', { message: err.message || 'Failed to join room channel.' });
      }
    });

    // Leave room channel
    socket.on('leave_room', (roomId: string) => {
      if (typeof roomId !== 'string') return;
      socket.leave(`room:${roomId}`);
      try {
        noteLeftRoom(io!, roomId, getSocketUser(socket).userId);
      } catch {}
      afterLeaving(io!, [roomId]);
    });

    // A page has loaded on the screen of the room's new phase: its team has arrived (the auction
    // and the tournament start once every connected team has, see arrival-barrier.ts).
    socket.on('room:arrived', (data: { roomId?: unknown; phase?: unknown }) => {
      if (!data || typeof data.roomId !== 'string') return;
      if (data.phase !== 'AUCTION' && data.phase !== 'SIMULATION') return;
      try {
        void noteArrival(io!, data.roomId, data.phase as BarrierPhase, getSocketUser(socket).userId).catch((err) =>
          console.error('[Socket] room:arrived failed:', err)
        );
      } catch {}
    });

    // Gone: a room waiting for its managers no longer waits for this one.
    let roomsOnLeave: string[] = [];
    socket.on('disconnecting', () => {
      roomsOnLeave = Array.from(socket.rooms)
        .map((name) => /^room:([^:]+)$/.exec(name)?.[1])
        .filter((id): id is string => Boolean(id));
    });
    socket.on('disconnect', () => afterLeaving(io!, roomsOnLeave));

    // Private user channel joining is handled (own channel only) in chat.handler.ts.
  });

  // 3. Periodically disconnect sockets whose sessions were revoked or expired.
  if (globalForSocket.__socketSessionSweep) clearInterval(globalForSocket.__socketSessionSweep);
  globalForSocket.__socketSessionSweep = startSessionSweep(io, SESSION_SWEEP_INTERVAL_MS);

  // Lot timer -> votes (re-checked on every new lot) and automatic phases (auction finished).
  // The AI teams of practice auctions follow the same events (the demo driver ignores other rooms).
  setAuctionLifecycleHooks({
    onLotChanged: (srv, roomId) => {
      void demoOnLotChanged(srv, roomId);
      return evaluateAuctionVotes(srv, roomId);
    },
    onAuctionCompleted: (srv, roomId) => {
      clearAuctionVotes(roomId);
      void demoOnAuctionCompleted(srv, roomId);
      return driveRoomPhase(srv, roomId);
    },
    onBidPlaced: (srv, roomId, lotId, teamId, amount) => demoOnBidPlaced(srv, roomId, lotId, teamId, amount),
    onLotClosed: (srv, roomId, result) => demoOnLotClosed(srv, roomId, result),
  });

  // Automatically restore and resume running auctions on server boot, then re-arm the
  // phase timers (trading, squad submission) and resume running tournaments. Both wait for
  // the database first: it may still be starting.
  // ROOM_PHASE_RESTORE=off skips the second pass: the test suite starts many servers in
  // parallel against one shared database, and one test's server must not drive the rooms
  // another test is working on.
  waitForDatabase()
    .then(() => restoreActiveAuctions(io))
    .catch((err) => {
      console.error('Failed to restore active auctions on startup:', err);
    })
    .then(() => (process.env.ROOM_PHASE_RESTORE === 'off' ? undefined : restoreRoomPhases(io)));

  return io;
}

/**
 * A member left some of the room's pages: rooms waiting for arrivals check again, and squad
 * submission may now be over (every manager still online has locked an eleven).
 */
function afterLeaving(io: SocketIOServer, roomIds: string[]) {
  setTimeout(() => {
    recheckArrivalBarriers(io);
    for (const roomId of roomIds) {
      void getRoomPhase(roomId)
        .then((state) => (state.phase === 'SQUAD_SUBMISSION' ? driveRoomPhase(io, roomId) : null))
        .catch(() => undefined);
    }
  }, 0);
}

/** Resolves once the database answers, checking again every `retryMs` until it does. */
export async function waitForDatabase(
  probe: () => Promise<unknown> = () => prisma.$queryRaw`SELECT 1`,
  retryMs = 5000
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await probe();
      if (attempt > 1) console.log('[Startup] Database reachable: restoring auctions and room phases.');
      return;
    } catch (err: any) {
      if (attempt === 1) {
        const reason = String(err?.message ?? err).split('\n')[0];
        console.error(`[Startup] Database not reachable (${reason}); checking again every ${retryMs / 1000}s before restoring auctions and room phases.`);
      }
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
}

export function getSocketServer(): SocketIOServer | null {
  return globalForSocket.__socketIO ?? null;
}
