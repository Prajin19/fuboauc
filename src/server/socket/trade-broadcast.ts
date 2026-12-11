import type { Server as SocketIOServer } from 'socket.io';
import type { TradeOfferDto, TradeTransactionDto } from '@/modules/trading/types';
import type { TradingWindowSnapshot } from '@/modules/trading/types';
import { onTradeOfferMade } from './trading-votes';

/**
 * Room-wide trade announcements on the `room_trading:<roomId>` channel. Shared by the
 * Socket.IO handlers and the REST routes so both paths send the same events.
 * `io` may be null (no socket server, e.g. in tests); then nothing is sent.
 *
 * Offer DTOs are built for one viewer: canAccept / canCounter / canReject / canWithdraw
 * describe what THAT user may do. A broadcast goes to everyone, so those flags are cleared
 * here; each client asks for its own copy of the offer to get its own buttons back.
 */

type OfferEvent = 'trade:new-offer' | 'trade:counteroffer' | 'trade:accepted' | 'trade:rejected' | 'trade:withdrawn';

export function neutralOffer<T extends Partial<TradeOfferDto>>(offer: T): T {
  return { ...offer, canAccept: false, canCounter: false, canReject: false, canWithdraw: false };
}

function channelOf(roomId: string) {
  return `room_trading:${roomId}`;
}

export function announceOffer(io: SocketIOServer | null, event: OfferEvent, offer: TradeOfferDto): void {
  io?.to(channelOf(offer.roomId)).emit(event, neutralOffer(offer));
  // The team that proposed these terms wants to trade: its Skip Trading vote is withdrawn.
  if (event === 'trade:new-offer' || event === 'trade:counteroffer') onTradeOfferMade(io, offer.roomId, offer.proposingTeamId);
}

export function announceAcceptResult(
  io: SocketIOServer | null,
  result: { offer: TradeOfferDto; executed: boolean; transaction?: TradeTransactionDto }
): void {
  if (!io) return;
  const channel = channelOf(result.offer.roomId);
  if (result.executed) {
    // Executed without a transaction means the other side's simultaneous accept ran the
    // trade, and that call announces it; announcing again would show it twice.
    if (!result.transaction) return;
    io.to(channel).emit('trade:executed', { offer: neutralOffer(result.offer), transaction: result.transaction });
    io.to(channel).emit('trade:ownership-updated', { roomId: result.offer.roomId });
    return;
  }
  io.to(channel).emit('trade:accepted', neutralOffer(result.offer));
}

export function announceTradeExpired(io: SocketIOServer | null, offer: { roomId: string }, reason: string): void {
  io?.to(channelOf(offer.roomId)).emit('trade:expired', { offer: neutralOffer(offer as Partial<TradeOfferDto>), reason });
}

export function announceWindow(io: SocketIOServer | null, snapshot: TradingWindowSnapshot): void {
  io?.to(channelOf(snapshot.roomId)).emit('trade:window-updated', snapshot);
}
