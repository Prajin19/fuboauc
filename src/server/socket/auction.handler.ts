import { Server as SocketIOServer, Socket } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { placeBid, ConcurrencyError, BiddingValidationError } from '@/modules/auction/bidding.service';
import {
  getAuctionSnapshot,
  pauseAuction,
  resumeAuction,
  advanceAuction,
  AUCTION_ENDS_ON_ITS_OWN,
  AUCTION_STARTS_ON_ITS_OWN,
} from '@/modules/auction/auction-state.service';
import { startLotTimer, stopLotTimer, recoverAndSyncAuction, isTimerActive } from './auction-timer';
import { castAuctionVote, clearAuctionVotes, evaluateAuctionVotes, onBidPlaced, VoteKind } from './auction-votes';
import { driveRoomPhase } from './phase-driver';
import { getSocketUser, isRoomMember, isRoomAdmin } from './socket-auth';

export function registerAuctionHandlers(io: SocketIOServer, socket: Socket) {
  /**
   * Verified identity for this socket (JWT + active session, checked at handshake
   * and re-validated before every event). Client-supplied tokens/userIds are ignored.
   */
  const authenticateUser = () => {
    const ctx = getSocketUser(socket);
    return { userId: ctx.userId };
  };

  /**
   * Server-side administrator check for privileged auction controls.
   */
  const requireAdmin = async (roomId: string, userId: string): Promise<boolean> => {
    if (await isRoomAdmin(roomId, userId)) return true;
    socket.emit('auction:error', { message: 'Only the room administrator can perform this action.' });
    return false;
  };

  /**
   * Client joins the auction room
   */
  socket.on('auction:join', async (data: { roomId: string }) => {
    try {
      const { roomId } = data;
      const user = authenticateUser();

      if (!user || !user.userId) {
        socket.emit('auction:error', { message: 'Authentication required to join live auction arena.' });
        return;
      }

      // Check room membership
      const membership = await prisma.roomMembership.findUnique({
        where: {
          roomId_userId: { roomId, userId: user.userId },
        },
      });

      if (!membership) {
        socket.emit('auction:error', { message: 'You are not a registered participant in this room.' });
        return;
      }

      // Join socket room
      const channel = `auction:${roomId}`;
      socket.join(channel);

      // If timer is not active in memory, verify if this auction requires state recovery
      if (!isTimerActive(roomId)) {
        await recoverAndSyncAuction(io, roomId);
      }

      // Return current snapshot
      const snapshot = await getAuctionSnapshot(roomId, user.userId);
      if (snapshot) {
        socket.emit('auction:state', snapshot);
      }

      // A newly connected team changes how many votes are needed (and gets the counts).
      void evaluateAuctionVotes(io, roomId);
    } catch (err: any) {
      console.error('[Socket] auction:join error:', err);
      socket.emit('auction:error', { message: err.message || 'Failed to join auction.' });
    }
  });

  /**
   * Client leaves auction channel
   */
  socket.on('auction:leave', (data: { roomId: string }) => {
    socket.leave(`auction:${data.roomId}`);
    if (data?.roomId) void evaluateAuctionVotes(io, data.roomId);
  });

  // A disconnect changes which teams are connected: re-check their rooms' votes.
  let auctionRoomsOnDisconnect: string[] = [];
  socket.on('disconnecting', () => {
    auctionRoomsOnDisconnect = Array.from(socket.rooms)
      .filter((r) => r.startsWith('auction:'))
      .map((r) => r.slice('auction:'.length));
  });
  socket.on('disconnect', () => {
    for (const roomId of auctionRoomsOnDisconnect) void evaluateAuctionVotes(io, roomId);
  });

  /**
   * Any team member votes ready (before the auction: from the lobby or the auction page), to
   * skip the current player or to stop the auction (vote: false withdraws). Ready needs every
   * franchise; skip and stop every connected team -> it happens.
   */
  socket.on('auction:vote', async (data: { roomId: string; kind: VoteKind; vote?: boolean }) => {
    try {
      const user = authenticateUser();
      if (!data?.roomId || (data.kind !== 'skip' && data.kind !== 'stop' && data.kind !== 'ready')) {
        socket.emit('auction:error', { message: 'Invalid vote.' });
        return;
      }
      // Both channels are joined only after the room membership check.
      const lobbyVote = data.kind === 'ready' && socket.rooms.has(`room:${data.roomId}`);
      if (!lobbyVote && !socket.rooms.has(`auction:${data.roomId}`)) {
        socket.emit('auction:error', { message: 'Join the auction before voting.' });
        return;
      }
      await castAuctionVote(io, data.roomId, user.userId, data.kind, data.vote !== false);
    } catch (err: any) {
      socket.emit('auction:error', { message: err.message || 'Failed to record vote.' });
    }
  });

  /**
   * Client requests full auction state snapshot
   */
  socket.on('auction:request-state', async (data: { roomId: string }) => {
    try {
      const user = authenticateUser();
      if (!(await isRoomMember(data?.roomId, user.userId))) {
        socket.emit('auction:error', { message: 'You are not a registered participant in this room.' });
        return;
      }
      if (!isTimerActive(data.roomId)) {
        await recoverAndSyncAuction(io, data.roomId);
      }
      const snapshot = await getAuctionSnapshot(data.roomId, user.userId);
      if (snapshot) {
        socket.emit('auction:state', snapshot);
      }
    } catch (err: any) {
      socket.emit('auction:error', { message: err.message || 'Failed to fetch auction state.' });
    }
  });

  /**
   * Client places a bid
   */
  socket.on(
    'auction:place-bid',
    async (data: {
      roomId: string;
      lotId: string;
      teamId: string;
      amount: number;
    }) => {
      try {
        const { roomId, lotId, teamId, amount } = data;
        const user = authenticateUser();

        if (!user) {
          socket.emit('auction:error', { message: 'Authentication required to place bids.' });
          return;
        }

        const bidResult = await placeBid({
          roomId,
          lotId,
          teamId,
          userId: user.userId,
          amount,
        });

        if (bidResult.success) {
          // Broadcast bid update to everyone in the room
          io.to(`auction:${roomId}`).emit('auction:bid-updated', {
            roomId,
            lotId,
            bid: bidResult.bid,
            currentPrice: bidResult.currentPrice,
            winningTeamId: bidResult.currentWinningTeamId,
            winningTeamName: bidResult.currentWinningTeamName,
            timerEndsAt: bidResult.timerEndsAt,
            extended: bidResult.extended,
          });

          // Also broadcast updated state snapshot
          const updatedSnapshot = await getAuctionSnapshot(roomId);
          if (updatedSnapshot) {
            io.to(`auction:${roomId}`).emit('auction:state', updatedSnapshot);
          }
          // The bidder's and the outbid team's skip votes are withdrawn; if every other team
          // skipped him, he is sold now.
          void onBidPlaced(io, roomId, lotId, teamId, amount);
        }
      } catch (err: any) {
        if (err instanceof ConcurrencyError || err instanceof BiddingValidationError) {
          socket.emit('auction:error', { message: err.message });
        } else {
          console.error('[Socket] auction:place-bid error:', err);
          socket.emit('auction:error', { message: err.message || 'Failed to place bid.' });
        }
      }
    }
  );

  /**
   * Admin starts the auction: refused. It starts when every franchise is ready, or when its
   * countdown ends (startAuctionNow in the phase driver).
   */
  socket.on('auction:admin-start', () => {
    socket.emit('auction:error', { message: AUCTION_STARTS_ON_ITS_OWN });
  });

  /**
   * Admin pauses the auction
   */
  socket.on('auction:admin-pause', async (data: { roomId: string }) => {
    try {
      const { roomId } = data;
      const user = authenticateUser();
      if (!user) {
        socket.emit('auction:error', { message: 'Authentication required.' });
        return;
      }

      if (!(await requireAdmin(roomId, user.userId))) return;

      await pauseAuction(roomId, user.userId);
      stopLotTimer(roomId);

      io.to(`auction:${roomId}`).emit('auction:paused', {
        roomId,
        pausedAt: new Date().toISOString(),
      });

      const snapshot = await getAuctionSnapshot(roomId);
      if (snapshot) {
        io.to(`auction:${roomId}`).emit('auction:state', snapshot);
      }
    } catch (err: any) {
      socket.emit('auction:error', { message: err.message || 'Failed to pause auction.' });
    }
  });

  /**
   * Admin resumes the auction
   */
  socket.on('auction:admin-resume', async (data: { roomId: string }) => {
    try {
      const { roomId } = data;
      const user = authenticateUser();
      if (!user) {
        socket.emit('auction:error', { message: 'Authentication required.' });
        return;
      }

      if (!(await requireAdmin(roomId, user.userId))) return;

      await resumeAuction(roomId, user.userId);
      startLotTimer(io, roomId);

      io.to(`auction:${roomId}`).emit('auction:resumed', {
        roomId,
        resumedAt: new Date().toISOString(),
      });

      const snapshot = await getAuctionSnapshot(roomId);
      if (snapshot) {
        io.to(`auction:${roomId}`).emit('auction:state', snapshot);
      }
    } catch (err: any) {
      socket.emit('auction:error', { message: err.message || 'Failed to resume auction.' });
    }
  });

  /**
   * Admin advances to next lot
   */
  socket.on('auction:admin-next-lot', async (data: { roomId: string }) => {
    try {
      const { roomId } = data;
      const user = authenticateUser();
      if (!user) {
        socket.emit('auction:error', { message: 'Authentication required.' });
        return;
      }

      // Verify admin
      if (!(await requireAdmin(roomId, user.userId))) return;

      // Admin Skip / Next Lot: the running player is closed as UNSOLD and the next lot starts.
      const adv = await advanceAuction(roomId, { skipCurrentLot: true });
      if (adv.type !== 'AUCTION_COMPLETED') {
        startLotTimer(io, roomId);
        void evaluateAuctionVotes(io, roomId);
      } else {
        clearAuctionVotes(roomId);
        void driveRoomPhase(io, roomId);
      }

      const snapshot = await getAuctionSnapshot(roomId);
      if (snapshot) {
        io.to(`auction:${roomId}`).emit('auction:state', snapshot);
      }
    } catch (err: any) {
      socket.emit('auction:error', { message: err.message || 'Failed to advance lot.' });
    }
  });

  /**
   * Admin ends the auction: refused. The auction ends on its own or by the teams' Stop vote.
   */
  socket.on('auction:admin-end', () => {
    socket.emit('auction:error', { message: AUCTION_ENDS_ON_ITS_OWN });
  });

  /**
   * Admin resumes unsold round
   */
  socket.on('auction:admin-resume-unsold', async (data: { roomId: string; clearance?: boolean }) => {
    try {
      const { roomId } = data;
      const user = authenticateUser();
      if (!user) {
        socket.emit('auction:error', { message: 'Authentication required.' });
        return;
      }

      if (!(await requireAdmin(roomId, user.userId))) return;

      const adv = await advanceAuction(roomId, { clearanceRound: data?.clearance === true, adminResume: true });
      if (adv.type !== 'AUCTION_COMPLETED') {
        startLotTimer(io, roomId);
      } else {
        void driveRoomPhase(io, roomId);
      }

      io.to(`auction:${roomId}`).to(`room:${roomId}`).emit('room:status-updated', {
        roomId,
        status: 'AUCTION_ACTIVE',
      });

      const snapshot = await getAuctionSnapshot(roomId, user.userId);
      if (snapshot) {
        io.to(`auction:${roomId}`).to(`room:${roomId}`).emit('auction:state', snapshot);
      }
    } catch (err: any) {
      socket.emit('auction:error', { message: err.message || 'Failed to resume unsold round.' });
    }
  });
}
