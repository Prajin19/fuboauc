import { Server as SocketIOServer, Socket } from 'socket.io';
import { getTradingWindowSnapshot, resolveRoom, TRADING_IS_AUTOMATIC } from '@/modules/trading/trading-window.service';
import {
  createTradeProposal,
  getTradeOfferById,
  withdrawTradeOffer,
  rejectTradeOffer,
} from '@/modules/trading/trade-offer.service';
import { createCounterOffer } from '@/modules/trading/trade-negotiation.service';
import { acceptTradeOffer } from '@/modules/trading/trade-execution.service';
import { TradeExecutionAbortedError } from '@/modules/trading/trade-validation.service';
import { getSocketUser, isRoomMember } from './socket-auth';
import { announceAcceptResult, announceOffer, announceTradeExpired } from './trade-broadcast';
import { castTradingSkipVote, evaluateTradingVotes, noteLeftRoom } from './trading-votes';

export function registerTradeHandlers(io: SocketIOServer, socket: Socket) {
  // Identity from the verified handshake + active session only; payload tokens are ignored.
  const authenticateUser = () => ({ userId: getSocketUser(socket).userId });

  /**
   * Join Trading Room socket channel
   */
  socket.on('trade:join-room', async (data: { roomId: string }) => {
    try {
      const user = authenticateUser();
      if (!user) {
        socket.emit('trade:error', { message: 'Authentication required to join trading room.' });
        return;
      }

      const room = await resolveRoom(data.roomId);
      if (!(await isRoomMember(room.id, user.userId))) {
        socket.emit('trade:error', { message: 'You are not a member of this room.' });
        return;
      }
      socket.join(`room_trading:${room.id}`);
      socket.emit('trade:joined', { roomId: room.id });
      void evaluateTradingVotes(io, room.id); // the Skip Trading counts, with this team online
    } catch (err: any) {
      socket.emit('trade:error', { message: err.message || 'Failed to join trading room' });
    }
  });

  /**
   * Leave Trading Room socket channel
   */
  socket.on('trade:leave-room', async (data: { roomId: string }) => {
    try {
      socket.leave(`room_trading:${data.roomId}`);
      if (typeof data?.roomId === 'string') noteLeftRoom(io, data.roomId, authenticateUser().userId);
    } catch {}
  });

  // Closing every page of the room takes the team offline for the Skip Trading votes (after a grace period).
  let roomsOnDisconnect: string[] = [];
  socket.on('disconnecting', () => {
    roomsOnDisconnect = Array.from(socket.rooms)
      .map((r) => (r.startsWith('room_trading:') ? r.slice('room_trading:'.length) : /^room:[^:]+$/.test(r) ? r.slice('room:'.length) : null))
      .filter((r): r is string => Boolean(r));
  });
  socket.on('disconnect', () => {
    try {
      const { userId } = authenticateUser();
      for (const roomId of Array.from(new Set(roomsOnDisconnect))) noteLeftRoom(io, roomId, userId);
    } catch {}
  });

  /**
   * A team member votes to skip the rest of trading (vote: false withdraws the team's vote).
   * Trading ends at once when every team online has voted.
   */
  socket.on('trade:vote-skip', async (data: { roomId: string; vote?: boolean }) => {
    try {
      const { userId } = authenticateUser();
      // The channel is joined only after the room membership check.
      if (!data?.roomId || !socket.rooms.has(`room_trading:${data.roomId}`)) {
        socket.emit('trade:error', { message: 'Open the transfer market before voting.' });
        return;
      }
      await castTradingSkipVote(io, data.roomId, userId, data.vote !== false);
    } catch (err: any) {
      socket.emit('trade:error', { message: err.message || 'Failed to record vote.' });
    }
  });

  /**
   * Admin Window Control
   */
  // Refused: trading opens and closes only on the server's schedule.
  socket.on('trade:window-control', () => {
    socket.emit('trade:error', { message: TRADING_IS_AUTOMATIC });
  });

  /**
   * Create Trade Proposal
   */
  socket.on('trade:create', async (data: {
    roomId: string;
    senderTeamId: string;
    receiverTeamId: string;
    offeredPlayerIds: string[];
    requestedPlayerIds: string[];
    message?: string;
  }) => {
    try {
      const user = authenticateUser();
      if (!user) {
        socket.emit('trade:error', { message: 'Authentication required to propose a trade.' });
        return;
      }

      const offer = await createTradeProposal(user.userId, data.roomId, data.senderTeamId, {
        receiverTeamId: data.receiverTeamId,
        offeredPlayerIds: data.offeredPlayerIds,
        requestedPlayerIds: data.requestedPlayerIds,
        message: data.message,
      });

      // Broadcast new offer to room participants
      announceOffer(io, 'trade:new-offer', offer);
    } catch (err: any) {
      socket.emit('trade:error', { message: err.message || 'Failed to submit trade proposal' });
    }
  });

  /**
   * Counteroffer
   */
  socket.on('trade:counter', async (data: {
    tradeOfferId: string;
    offeredPlayerIds: string[];
    requestedPlayerIds: string[];
    message?: string;
  }) => {
    try {
      const user = authenticateUser();
      if (!user) {
        socket.emit('trade:error', { message: 'Authentication required to counteroffer.' });
        return;
      }

      const offer = await createCounterOffer(user.userId, data.tradeOfferId, {
        offeredPlayerIds: data.offeredPlayerIds,
        requestedPlayerIds: data.requestedPlayerIds,
        message: data.message,
      });

      announceOffer(io, 'trade:counteroffer', offer);
    } catch (err: any) {
      socket.emit('trade:error', { message: err.message || 'Failed to submit counteroffer' });
    }
  });

  /**
   * Accept Trade
   */
  socket.on('trade:accept', async (data: { tradeOfferId: string; versionNumber: number }) => {
    try {
      const user = authenticateUser();
      if (!user) {
        socket.emit('trade:error', { message: 'Authentication required to accept trade.' });
        return;
      }

      const result = await acceptTradeOffer(user.userId, data.tradeOfferId, data.versionNumber);
      announceAcceptResult(io, result);
    } catch (err: any) {
      if (err instanceof TradeExecutionAbortedError && err.expiredOffer) {
        announceTradeExpired(io, err.expiredOffer as { roomId: string }, err.message);
      }
      socket.emit('trade:error', { message: err.message || 'Failed to accept trade' });
    }
  });

  /**
   * Reject Trade
   */
  socket.on('trade:reject', async (data: { tradeOfferId: string }) => {
    try {
      const user = authenticateUser();
      if (!user) return;

      const offer = await rejectTradeOffer(user.userId, data.tradeOfferId);
      announceOffer(io, 'trade:rejected', offer);
    } catch (err: any) {
      socket.emit('trade:error', { message: err.message || 'Failed to reject trade' });
    }
  });

  /**
   * Withdraw Trade
   */
  socket.on('trade:withdraw', async (data: { tradeOfferId: string }) => {
    try {
      const user = authenticateUser();
      if (!user) return;

      const offer = await withdrawTradeOffer(user.userId, data.tradeOfferId);
      announceOffer(io, 'trade:withdrawn', offer);
    } catch (err: any) {
      socket.emit('trade:error', { message: err.message || 'Failed to withdraw trade' });
    }
  });
}
