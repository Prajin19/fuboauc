import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { TradingWindowStatus } from '@prisma/client';
import { endTradingNow } from './phase-driver';

/**
 * "Skip Trading" votes, like the auction's Skip and Stop votes: once every team online in the
 * room has voted to skip the rest of trading, the trading window closes at once (as if its timer
 * had run out: pending offers expire, squad submission starts) instead of everyone waiting for the
 * timer. A team is online while one of its members has a page of the room open, and for a short
 * grace period after its last page closed, so a reload or moving between the room's pages does
 * not let the others end trading without it; a team that stays away stops counting. Proposing or
 * countering an offer withdraws the proposing team's vote (it wants to trade after all). Votes
 * belong to one trading window and are kept in memory: a restart clears them.
 */
export interface TradingSkipStatus {
  roomId: string;
  /** Teams online that voted to skip. */
  yes: number;
  /** Teams online: trading ends when all of them have voted. */
  needed: number;
  teamIds: string[];
  /** This vote ended trading. */
  ended: boolean;
}

/** How long a team still counts as online after its last page of the room closed (tests shorten it). */
export const tradingVoteTimings = { offlineGraceMs: 10_000 };

interface WindowVotes {
  /** The trading window these votes belong to (its opening time). */
  openedAt: number;
  skip: Set<string>;
}

const g = globalThis as unknown as {
  __tradingVotes?: Map<string, WindowVotes>;
  __tradingVoteQueues?: Map<string, Promise<unknown>>;
  __tradingLeftAt?: Map<string, number>;
};
const votes = (g.__tradingVotes ??= new Map<string, WindowVotes>());
const queues = (g.__tradingVoteQueues ??= new Map<string, Promise<unknown>>());
/** `${roomId}:${userId}` -> when that user last left one of the room's pages. */
const leftAt = (g.__tradingLeftAt ??= new Map<string, number>());

/** One vote evaluation at a time per room. */
function serialized<T>(roomId: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(roomId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  queues.set(
    roomId,
    run.catch(() => undefined)
  );
  return run;
}

/** Channels a member's open page of the room is in: every room page, and the trading page. */
const roomChannels = (roomId: string) => [`room:${roomId}`, `room_trading:${roomId}`];

const noVotes = (roomId: string): TradingSkipStatus => ({ roomId, yes: 0, needed: 0, teamIds: [], ended: false });

/** The open trading window's votes and who is online, or null when trading is not open. */
async function tally(io: SocketIOServer, roomId: string) {
  const window = await prisma.tradingWindow.findUnique({ where: { roomId }, select: { status: true, openedAt: true } });
  if (window?.status !== TradingWindowStatus.OPEN || !window.openedAt) {
    votes.delete(roomId);
    return null;
  }
  const [teams, sockets] = await Promise.all([
    prisma.team.findMany({ where: { roomId }, select: { id: true, captainId: true, members: { select: { userId: true } } } }),
    io.in(roomChannels(roomId)).fetchSockets(),
  ]);
  let v = votes.get(roomId);
  if (!v || v.openedAt !== window.openedAt.getTime()) {
    v = { openedAt: window.openedAt.getTime(), skip: new Set() };
    votes.set(roomId, v);
  }
  const now = Date.now();
  const online = new Set(sockets.map((s) => (s.data as any)?.auth?.userId).filter(Boolean));
  const grace = tradingVoteTimings.offlineGraceMs;
  const present = (userId: string) => online.has(userId) || now - (leftAt.get(`${roomId}:${userId}`) ?? -Infinity) < grace;
  const connected = teams.filter((t) => present(t.captainId) || t.members.some((m) => present(m.userId))).map((t) => t.id);
  const voted = connected.filter((id) => v!.skip.has(id));
  const status: TradingSkipStatus = { roomId, yes: voted.length, needed: connected.length, teamIds: voted, ended: false };
  return { status, v };
}

async function evaluateNow(io: SocketIOServer, roomId: string): Promise<TradingSkipStatus> {
  const t = await tally(io, roomId);
  if (!t) return noVotes(roomId);
  const { status } = t;
  if (status.needed > 0 && status.yes === status.needed && (await endTradingNow(io, roomId))) {
    votes.delete(roomId);
    const ended = { ...status, ended: true };
    io.to(`room_trading:${roomId}`).emit('trade:skip-votes', ended);
    return ended;
  }
  io.to(`room_trading:${roomId}`).emit('trade:skip-votes', status);
  return status;
}

/** A member votes for their team to skip the rest of trading (vote: false withdraws it). */
export function castTradingSkipVote(io: SocketIOServer, roomId: string, userId: string, vote: boolean) {
  return serialized(roomId, async () => {
    const team = await prisma.team.findFirst({
      where: { roomId, OR: [{ captainId: userId }, { members: { some: { userId } } }] },
      select: { id: true },
    });
    if (!team) throw new Error('Only members of a team in this room can vote.');
    const t = await tally(io, roomId);
    if (!t) throw new Error('Trading is not open.');
    if (vote) t.v.skip.add(team.id);
    else t.v.skip.delete(team.id);
    return evaluateNow(io, roomId);
  });
}

/** Re-checks the votes (someone opened a page of the room, or a vote may now be unanimous) and sends the counts. */
export function evaluateTradingVotes(io: SocketIOServer, roomId: string) {
  return serialized(roomId, () => evaluateNow(io, roomId)).catch((err) => {
    console.error(`[TradingVotes] Could not evaluate votes for room ${roomId}:`, err);
    return null;
  });
}

/**
 * A member left a page of the room (closed it, reloaded or moved to another page). Their team
 * still counts as online for the grace period; after it the votes are checked again, since a
 * team that stayed away no longer holds the others back.
 */
export function noteLeftRoom(io: SocketIOServer, roomId: string, userId: string) {
  const now = Date.now();
  leftAt.forEach((at, key) => {
    if (now - at >= tradingVoteTimings.offlineGraceMs) leftAt.delete(key);
  });
  leftAt.set(`${roomId}:${userId}`, now);
  if (!votes.get(roomId)?.skip.size) return; // nobody voted: a missing team cannot make it unanimous
  setTimeout(() => void evaluateTradingVotes(io, roomId), tradingVoteTimings.offlineGraceMs + 250);
}

/** A team proposed or countered an offer: it wants to trade after all, so its vote is withdrawn. */
export function onTradeOfferMade(io: SocketIOServer | null, roomId: string, teamId: string) {
  // Withdrawn at once, so a check already queued cannot end trading on this vote.
  if (!votes.get(roomId)?.skip.delete(teamId) || !io) return;
  void evaluateTradingVotes(io, roomId); // the new counts
}
