import { prisma } from '../../src/lib/prisma';
import { RoomStatus } from '@prisma/client';
import {
  closeTradingWindowForPhase,
  openTradingWindowForPhase,
} from '../../src/modules/trading/trading-window.service';

/**
 * Nobody opens or closes trading by hand any more: it opens when the auction ends and closes
 * when its timer runs out. Tests that need a trading window use the server's own functions.
 */

/** Opens trading the way the server does when an auction ends (room in TRADING first). */
export async function openTradingForTest(roomId: string) {
  await prisma.room.update({ where: { id: roomId }, data: { status: RoomStatus.TRADING } });
  await openTradingWindowForPhase(roomId, new Date());
  return prisma.tradingWindow.findUniqueOrThrow({ where: { roomId } });
}

/** Runs the trading clock out and closes trading the way the server's timer does. */
export async function closeTradingForTest(roomId: string) {
  await prisma.tradingWindow.update({ where: { roomId }, data: { closesAt: new Date(Date.now() - 1000) } });
  await closeTradingWindowForPhase(roomId);
}
