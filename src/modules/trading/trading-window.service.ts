import { prisma } from '@/lib/prisma';
import { TradingWindowStatus } from '@prisma/client';
import { TradingWindowSnapshot } from './types';
import { resolveRoom } from '@/modules/chat/room-chat.service';
export { resolveRoom };

export class TradingWindowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TradingWindowError';
  }
}

/**
 * Get or initialize the TradingWindow model for a room.
 */
export async function getOrCreateTradingWindow(roomId: string) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { settings: true, tradingWindow: true },
  });

  if (!room) {
    throw new TradingWindowError(`Room with ID "${roomId}" not found`);
  }

  if (room.tradingWindow) {
    return room.tradingWindow;
  }

  const durationMinutes = room.settings?.tradingDurationMinutes ?? 15;

  return prisma.tradingWindow.create({
    data: {
      roomId: room.id,
      status: TradingWindowStatus.NOT_STARTED,
      durationMinutes,
      remainingSeconds: durationMinutes * 60,
    },
  });
}

/**
 * Trading is never controlled by hand: it opens when the auction ends and closes when its
 * timer runs out, or earlier when every team online votes to skip the rest of it (the
 * automatic room phases). Requests to open, pause, resume or close it get this answer.
 */
export const TRADING_IS_AUTOMATIC =
  'Trading opens automatically when the auction ends and closes when its timer runs out. It cannot be opened, paused, resumed or closed by hand.';

/**
 * Automatic phases: opens the trading window right after the auction, for the room's
 * trading duration. Only a window that has not been opened since `auctionCompletedAt` is
 * opened, so a repeated call keeps the running timer. Returns true when this call opened it.
 */
export async function openTradingWindowForPhase(roomId: string, auctionCompletedAt: Date): Promise<boolean> {
  const settings = await prisma.roomSettings.findUnique({ where: { roomId } });
  const durationMinutes = settings?.tradingDurationMinutes ?? 15;
  // Make sure the row exists (a concurrent creator may get there first: fine).
  await prisma.tradingWindow.createMany({
    data: [{ roomId, status: TradingWindowStatus.NOT_STARTED, durationMinutes }],
    skipDuplicates: true,
  });
  const now = new Date();
  const opened = await prisma.tradingWindow.updateMany({
    where: {
      roomId,
      status: { not: TradingWindowStatus.OPEN },
      OR: [{ openedAt: null }, { openedAt: { lt: auctionCompletedAt } }],
    },
    data: {
      status: TradingWindowStatus.OPEN,
      durationMinutes,
      openedAt: now,
      closesAt: new Date(now.getTime() + durationMinutes * 60 * 1000),
      remainingSeconds: durationMinutes * 60,
      pausedAt: null,
      version: { increment: 1 },
    },
  });
  return opened.count === 1;
}

/**
 * Automatic phases: closes an open trading window whose time is up and expires the offers
 * still pending. Only the call that actually closes it returns true.
 */
export function closeTradingWindowForPhase(roomId: string): Promise<boolean> {
  return closeWindow(roomId, { onlyWhenDue: true });
}

/**
 * Every team online voted to skip the rest of trading: closes the open window now, before its
 * time is up, exactly as when it runs out (pending offers expire, squad submission starts).
 * Only the call that actually closes it returns true.
 */
export function closeTradingWindowEarly(roomId: string): Promise<boolean> {
  return closeWindow(roomId, { onlyWhenDue: false });
}

async function closeWindow(roomId: string, { onlyWhenDue }: { onlyWhenDue: boolean }): Promise<boolean> {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const closed = await tx.tradingWindow.updateMany({
      where: { roomId, status: TradingWindowStatus.OPEN, ...(onlyWhenDue ? { closesAt: { lte: now } } : {}) },
      data: { status: TradingWindowStatus.CLOSED, closesAt: now, remainingSeconds: 0, version: { increment: 1 } },
    });
    if (closed.count === 0) return false;
    await tx.tradeOffer.updateMany({
      where: { roomId, status: { in: ['PENDING', 'COUNTERED'] } },
      data: { status: 'EXPIRED' },
    });
    return true;
  });
}

/**
 * Checks server-authoritative expiration and closes if overdue.
 */
export async function checkAndExpireTradingWindow(roomId: string): Promise<boolean> {
  const window = await prisma.tradingWindow.findUnique({ where: { roomId } });
  if (!window || window.status !== TradingWindowStatus.OPEN || !window.closesAt) {
    return false;
  }

  const now = new Date();
  if (now.getTime() >= window.closesAt.getTime()) {
    // Closed here or by a concurrent call: either way it is closed now.
    await closeTradingWindowForPhase(roomId);
    return true;
  }

  return false;
}

/**
 * Returns a serialized snapshot of the trading window for a room.
 */
export async function getTradingWindowSnapshot(roomCodeOrId: string): Promise<TradingWindowSnapshot> {
  const room = await resolveRoom(roomCodeOrId);
  const window = await getOrCreateTradingWindow(room.id);

  // Check expiration if open
  if (window.status === TradingWindowStatus.OPEN && window.closesAt) {
    const isNowExpired = await checkAndExpireTradingWindow(room.id);
    if (isNowExpired) {
      window.status = TradingWindowStatus.CLOSED;
      window.remainingSeconds = 0;
    }
  }

  const now = new Date();
  let remainingSeconds = 0;

  if (window.status === TradingWindowStatus.OPEN && window.closesAt) {
    remainingSeconds = Math.max(0, Math.floor((window.closesAt.getTime() - now.getTime()) / 1000));
  } else if (window.status === TradingWindowStatus.PAUSED) {
    remainingSeconds = window.remainingSeconds ?? 0;
  } else if (window.status === TradingWindowStatus.NOT_STARTED) {
    remainingSeconds = window.durationMinutes * 60;
  }

  const [activeOffersCount, completedTradesCount] = await Promise.all([
    prisma.tradeOffer.count({
      where: { roomId: room.id, status: { in: ['PENDING', 'COUNTERED'] } },
    }),
    prisma.tradeTransaction.count({
      where: { roomId: room.id },
    }),
  ]);

  return {
    roomId: room.id,
    status: window.status,
    durationMinutes: window.durationMinutes,
    openedAt: window.openedAt ? window.openedAt.toISOString() : null,
    closesAt: window.closesAt ? window.closesAt.toISOString() : null,
    remainingSeconds,
    isExpired: window.status === TradingWindowStatus.CLOSED,
    activeOffersCount,
    completedTradesCount,
  };
}
