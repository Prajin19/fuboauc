import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';
import { AuctionStatus, LotStatus, RoomStatus } from '@prisma/client';
import {
  advanceAuction,
  AdvanceResult,
  AuctionStateError,
  endAuction,
  getAuctionSnapshot,
} from '@/modules/auction/auction-state.service';
import { markAuctionReadyAutomatically } from '@/modules/rooms/service';
import { startLotTimer, stopLotTimer } from './auction-timer';
import { driveRoomPhase, startAuctionNow } from './phase-driver';

/**
 * "Ready", "Skip Lot" and "Stop Auction" votes. Ready is the lobby's vote: once the room has
 * two or more franchises, every franchise in it (connected or not) being ready starts the
 * auction at once, during registration as well as during the start countdown (which starts it
 * anyway when it runs out). Skip and stop count only teams with someone connected to the room's
 * auction channel, and a team that already has a full squad counts as "yes": a unanimous skip
 * closes the current player unsold; a unanimous stop (which includes every connected team
 * having a full squad) ends the auction, and trading starts automatically. Skip votes reset
 * with every new lot. Votes are kept in memory: a restart clears them.
 */
export type VoteKind = 'skip' | 'stop' | 'ready';

/** Room statuses before the auction (the lobby): Ready votes count, and lobby pages get the counts. */
const LOBBY_STATUSES: RoomStatus[] = [RoomStatus.WAITING, RoomStatus.REGISTRATION_CLOSED, RoomStatus.AUCTION_READY];
const inLobby = (status: RoomStatus | null | undefined): boolean => Boolean(status && LOBBY_STATUSES.includes(status));

export interface VoteTally {
  yes: number;
  needed: number;
  /** Teams counted as yes (voted, or full squad). */
  teamIds: string[];
}

export interface AuctionVoteStatus {
  roomId: string;
  lotId: string | null;
  connectedTeams: number;
  /** Connected teams with a full squad (always counted as yes). */
  fullTeamIds: string[];
  skip: VoteTally;
  stop: VoteTally;
  ready: VoteTally;
}

interface RoomVotes {
  lotId: string | null;
  skip: Set<string>;
  stop: Set<string>;
  ready: Set<string>;
}

const g = globalThis as unknown as {
  __auctionVotes?: Map<string, RoomVotes>;
  __auctionVoteQueues?: Map<string, Promise<unknown>>;
};
const votes = (g.__auctionVotes ??= new Map<string, RoomVotes>());
const queues = (g.__auctionVoteQueues ??= new Map<string, Promise<unknown>>());

/** One vote evaluation at a time per room, so two simultaneous votes cannot skip two lots. */
function serialized<T>(roomId: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(roomId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  queues.set(
    roomId,
    run.catch(() => undefined)
  );
  return run;
}

function votesFor(roomId: string, lotId: string | null): RoomVotes {
  let v = votes.get(roomId);
  if (!v) {
    v = { lotId, skip: new Set(), stop: new Set(), ready: new Set() };
    votes.set(roomId, v);
  }
  if (v.lotId !== lotId) {
    v.lotId = lotId;
    v.skip = new Set(); // a new lot: skip votes start again
    v.ready = new Set(); // (ready votes only count before the first lot)
  }
  return v;
}

export function clearAuctionVotes(roomId: string) {
  votes.delete(roomId);
}

async function tally(io: SocketIOServer, roomId: string) {
  const [room, auction, settings, teams, sockets] = await Promise.all([
    prisma.room.findUnique({ where: { id: roomId }, select: { status: true } }),
    prisma.auction.findUnique({ where: { roomId } }),
    prisma.roomSettings.findUnique({ where: { roomId }, select: { squadSize: true } }),
    prisma.team.findMany({
      where: { roomId },
      select: { id: true, captainId: true, members: { select: { userId: true } }, _count: { select: { squad: true } } },
    }),
    io.in(`auction:${roomId}`).fetchSockets(),
  ]);
  const online = new Set(sockets.map((s) => (s.data as any)?.auth?.userId).filter(Boolean));
  const connected = teams
    .filter((t) => online.has(t.captainId) || t.members.some((m) => online.has(m.userId)))
    .map((t) => t.id);
  const squadSize = settings?.squadSize ?? 15;
  const full = new Set(teams.filter((t) => t._count.squad >= squadSize).map((t) => t.id));
  const v = votesFor(roomId, auction?.currentLotId ?? null);
  const count = (set: Set<string>): VoteTally => {
    const ids = connected.filter((id) => full.has(id) || set.has(id));
    return { yes: ids.length, needed: connected.length, teamIds: ids };
  };
  // Ready counts every franchise in the room, connected or not (nobody has a squad yet).
  const readyIds = teams.filter((t) => v.ready.has(t.id)).map((t) => t.id);
  const status: AuctionVoteStatus = {
    roomId,
    lotId: v.lotId,
    connectedTeams: connected.length,
    fullTeamIds: connected.filter((id) => full.has(id)),
    skip: count(v.skip),
    stop: count(v.stop),
    ready: { yes: readyIds.length, needed: teams.length, teamIds: readyIds },
  };
  const allFull = connected.length > 0 && connected.every((id) => full.has(id));
  return { status, auction, allFull, roomStatus: room?.status ?? null };
}

/** Records a team's vote and acts on the result. Only members of a team in the room can vote. */
export function castAuctionVote(io: SocketIOServer, roomId: string, userId: string, kind: VoteKind, vote: boolean) {
  return serialized(roomId, async () => {
    const team = await prisma.team.findFirst({
      where: { roomId, OR: [{ captainId: userId }, { members: { some: { userId } } }] },
      select: { id: true },
    });
    if (!team) throw new Error('Only members of a team in this room can vote.');
    const auction = await prisma.auction.findUnique({ where: { roomId } });
    if (kind === 'ready') {
      const room = await prisma.room.findUnique({
        where: { id: roomId },
        select: { status: true, _count: { select: { teams: true } } },
      });
      if (!room || !inLobby(room.status)) throw new Error('The auction is not waiting to start.');
      if (room._count.teams < 2) throw new Error('At least two franchises are needed before the auction can start.');
    } else {
      if (!auction || auction.status === AuctionStatus.AUCTION_COMPLETED) throw new Error('The auction is not running.');
      if (auction.status === AuctionStatus.READY) throw new Error('The auction has not started yet.');
    }
    const v = votesFor(roomId, auction?.currentLotId ?? null);
    if (vote) v[kind].add(team.id);
    else v[kind].delete(team.id);
    return evaluateNow(io, roomId);
  });
}

/** Re-checks the votes (after a join, leave, disconnect, sale or new lot) and acts on them. */
export function evaluateAuctionVotes(io: SocketIOServer, roomId: string) {
  return serialized(roomId, () => evaluateNow(io, roomId)).catch((err) => {
    console.error(`[AuctionVotes] Could not evaluate votes for room ${roomId}:`, err);
    return null;
  });
}

/**
 * The lobby changed (a franchise was formed or left, or someone opened one of the room's
 * pages): a room whose franchise slots have all filled gets its start countdown, and every page
 * sees the Ready count, which may now be unanimous. Does nothing once the auction has started.
 */
export function refreshLobby(io: SocketIOServer, roomId: string) {
  return serialized(roomId, async () => {
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { status: true } });
    if (!inLobby(room?.status)) return null;
    if (await markAuctionReadyAutomatically(roomId, 'ROOM_FULL')) await announceStatus(io, roomId);
    return evaluateNow(io, roomId);
  }).catch((err) => {
    console.error(`[AuctionVotes] Could not refresh the lobby of room ${roomId}:`, err);
    return null;
  });
}

/** The room's status changed without its admin: its pages hear of it, and the start countdown is armed. */
async function announceStatus(io: SocketIOServer, roomId: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId }, select: { status: true } });
  if (!room) return;
  io.to(`room:${roomId}`).to(`auction:${roomId}`).emit('room:status-updated', { roomId, status: room.status });
  await driveRoomPhase(io, roomId);
}

async function evaluateNow(io: SocketIOServer, roomId: string): Promise<AuctionVoteStatus> {
  const { status, auction, allFull, roomStatus } = await tally(io, roomId);
  // Lobby pages show the Ready count too.
  const target = inLobby(roomStatus) ? io.to(`auction:${roomId}`).to(`room:${roomId}`) : io.to(`auction:${roomId}`);
  target.emit('auction:votes', status);

  // Ready: every franchise (two or more) is ready -> the auction starts now, during registration
  // too (the room is marked ready on the way, as the admin would). Once; the countdown may beat it.
  if (inLobby(roomStatus)) {
    if (status.ready.needed >= 2 && status.ready.yes === status.ready.needed) {
      const marked =
        roomStatus !== RoomStatus.AUCTION_READY && (await markAuctionReadyAutomatically(roomId, 'ALL_TEAMS_READY'));
      const started = await startAuctionNow(io, roomId);
      // It could not start (the room was told why): it waits in its start countdown instead,
      // as if the admin had marked it ready.
      if (marked && !started) await announceStatus(io, roomId);
    }
    return status;
  }
  if (
    !auction ||
    auction.status === AuctionStatus.READY ||
    auction.status === AuctionStatus.AUCTION_COMPLETED ||
    status.connectedTeams === 0
  ) {
    return status;
  }

  // Stop: every connected team voted (or has a full squad) -> the auction ends.
  if (status.stop.yes === status.stop.needed) {
    const room = await prisma.room.findUniqueOrThrow({ where: { id: roomId }, select: { adminId: true } });
    const endedBy = allFull ? 'FULL_SQUADS' : 'VOTE';
    const result = await endAuction(roomId, room.adminId, endedBy);
    if (!result.alreadyCompleted) {
      stopLotTimer(roomId);
      clearAuctionVotes(roomId);
      io.to(`auction:${roomId}`).emit('auction:completed', { roomId, completedAt: new Date().toISOString(), endedBy });
      const snapshot = await getAuctionSnapshot(roomId);
      if (snapshot) io.to(`auction:${roomId}`).emit('auction:state', snapshot);
      await driveRoomPhase(io, roomId);
    }
    return status;
  }

  // Skip: every connected team voted to skip the player on the block -> closed unsold.
  if (status.lotId && status.skip.yes === status.skip.needed && auction.status === AuctionStatus.LOT_ACTIVE && !auction.isPaused) {
    const lot = await prisma.auctionLot.findUnique({ where: { id: status.lotId }, select: { status: true } });
    if (lot?.status !== LotStatus.IN_AUCTION) return status;
    let adv: AdvanceResult;
    try {
      adv = await advanceAuction(roomId, { skipCurrentLot: true, expectedLotId: status.lotId });
    } catch (err) {
      if (!(err instanceof AuctionStateError)) throw err;
      // The timer moved on (or the auction was paused) meanwhile: nothing to skip.
      const fresh = await tally(io, roomId);
      io.to(`auction:${roomId}`).emit('auction:votes', fresh.status);
      return fresh.status;
    }
    if (adv.type === 'AUCTION_COMPLETED') {
      stopLotTimer(roomId);
      clearAuctionVotes(roomId);
      io.to(`auction:${roomId}`).emit('auction:completed', { roomId, completedAt: new Date().toISOString() });
      await driveRoomPhase(io, roomId);
    } else {
      startLotTimer(io, roomId);
    }
    const snapshot = await getAuctionSnapshot(roomId);
    if (snapshot) io.to(`auction:${roomId}`).emit('auction:state', snapshot);
    const next = await tally(io, roomId); // new lot: fresh skip count
    io.to(`auction:${roomId}`).emit('auction:votes', next.status);
    return next.status;
  }
  return status;
}
