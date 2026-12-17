import { Server as SocketIOServer } from 'socket.io';
import { lotOpening } from '@/modules/auction/lot-opening.store';
import { prisma } from '@/lib/prisma';
import { AuctionStatus, LotStatus, RoomStatus } from '@prisma/client';
import {
  advanceAuction,
  AdvanceResult,
  AuctionStateError,
  endAuction,
  finalizeCurrentLot,
  getAuctionSnapshot,
  LotCloseSource,
} from '@/modules/auction/auction-state.service';
import { nobodyElseCanBid } from '@/modules/auction/bidding.service';
import { markAuctionReadyAutomatically } from '@/modules/rooms/service';
import { announceLotClosed, notifyBidPlaced, startLotTimer, stopLotTimer } from './auction-timer';
import { driveRoomPhase, startAuctionNow } from './phase-driver';

/**
 * "Ready", "Skip Lot" and "Stop Auction" votes. Ready is the lobby's vote: once the room has
 * two or more franchises, every franchise in it (connected or not) being ready starts the
 * auction at once, during registration as well as during the start countdown (which starts it
 * anyway when it runs out). Skip and stop count only teams with someone connected to the room's
 * auction channel, and a team that already has a full squad counts as "yes": when every team
 * except the one holding the highest bid skips the current player (at least one team pressing
 * Skip, the bidder included), he is sold to that team at once instead of when the timer runs
 * out; with no bid, a unanimous skip closes him unsold. A bid withdraws the skip votes of the
 * bidder and of the team it outbid. A unanimous stop (which includes every connected team
 * having a full squad) ends the auction, and trading starts automatically. Skip votes reset
 * with every new lot. Votes are kept in memory: a restart clears them. Each check also closes
 * a live player no other team could bid on: sold to the highest bidder, or unsold when nobody
 * has bid because nobody can afford him.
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

/** Whether a team has voted to skip the player on the block now (read only). */
export function hasSkipVote(roomId: string, lotId: string, teamId: string): boolean {
  const v = votes.get(roomId);
  return Boolean(v && v.lotId === lotId && v.skip.has(teamId));
}

async function tally(io: SocketIOServer, roomId: string) {
  const [room, auction, settings, teams, sockets] = await Promise.all([
    prisma.room.findUnique({ where: { id: roomId }, select: { status: true } }),
    prisma.auction.findUnique({ where: { roomId } }),
    prisma.roomSettings.findUnique({ where: { roomId }, select: { squadSize: true, maxPlayers: true, auctionMode: true } }),
    prisma.team.findMany({
      where: { roomId },
      select: {
        id: true,
        captainId: true,
        aiPersonality: true,
        members: { select: { userId: true } },
        _count: { select: { squad: true } },
      },
    }),
    io.in(`auction:${roomId}`).fetchSockets(),
  ]);
  const online = new Set(sockets.map((s) => (s.data as any)?.auth?.userId).filter(Boolean));
  // The AI teams of a practice auction are always there, and cast their own skip votes: they
  // count as full only when they cannot add another player.
  const connected = teams
    .filter((t) => t.aiPersonality !== null || online.has(t.captainId) || t.members.some((m) => online.has(m.userId)))
    .map((t) => t.id);
  const squadSize = settings?.squadSize ?? 15;
  const aiFullAt = settings?.auctionMode ? settings.maxPlayers : squadSize;
  const full = new Set(
    teams.filter((t) => t._count.squad >= (t.aiPersonality !== null ? aiFullAt : squadSize)).map((t) => t.id)
  );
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
  const aiTeamIds = new Set(teams.filter((t) => t.aiPersonality !== null).map((t) => t.id));
  return { status, auction, allFull, roomStatus: room?.status ?? null, connected, aiTeamIds };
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

/**
 * A team bid on the player on the block: its own skip vote on him is withdrawn (it wants him
 * after all), and so is the vote of the team it outbid (cast while that team led, it meant
 * "finish now", not "I don't want him"). Then the votes are checked again, since every other
 * team may already have skipped him, or no other team may be able to place a higher bid (he is
 * then sold to the bidder at once).
 */
export function onBidPlaced(io: SocketIOServer, roomId: string, lotId: string, teamId: string, amount: number) {
  // Queued before the hook runs, so votes the hook casts count after this bid's withdrawals.
  const checked = serialized(roomId, async () => {
    // The team that led until this bid placed the highest bid below it.
    const outbid = await prisma.bid.findFirst({
      where: { lotId, amount: { lt: amount } },
      orderBy: [{ amount: 'desc' }, { timestamp: 'desc' }],
      select: { teamId: true },
    });
    const v = votes.get(roomId);
    if (v?.lotId === lotId) {
      v.skip.delete(teamId);
      if (outbid) v.skip.delete(outbid.teamId);
    }
    return evaluateNow(io, roomId);
  }).catch((err) => {
    console.error(`[AuctionVotes] Could not check the votes after a bid in room ${roomId}:`, err);
    return null;
  });
  notifyBidPlaced(io, roomId, lotId, teamId, amount);
  return checked;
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

/**
 * Closes the player on the block now: sold at its current bid to `leader`, the team holding
 * that bid, or unsold when `leader` is null (nobody has bid). Locked, and only if the lot is
 * still live with its highest bid still `leader`'s. Then the room hears of it, and the next
 * player follows after the usual pause.
 */
async function closeNow(io: SocketIOServer, roomId: string, lotId: string, leader: string | null, source: LotCloseSource) {
  const closed = await finalizeCurrentLot(roomId, { source, closeIf: { lotId, leader } });
  if (!closed) return;
  stopLotTimer(roomId);
  await announceLotClosed(io, roomId, closed);
}

async function evaluateNow(io: SocketIOServer, roomId: string): Promise<AuctionVoteStatus> {
  const { status, auction, allFull, roomStatus, connected, aiTeamIds } = await tally(io, roomId);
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
  // The first player is held until the room's managers have arrived: no vote or automatic close
  // acts on him before bidding opens.
  if (lotOpening(roomId, auction.currentLotId)) return status;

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

  // Sold early: every connected team except the one holding the highest bid skips the player
  // (a full squad counts, as above) and at least one team pressed Skip, the bidder's own press
  // ("finish now") included: nobody else wants him, so he goes to the highest bidder at its bid
  // now instead of when the timer runs out.
  if (status.lotId && auction.status === AuctionStatus.LOT_ACTIVE && !auction.isPaused) {
    const lot = await prisma.auctionLot.findUnique({
      where: { id: status.lotId },
      select: { status: true, currentWinningTeamId: true },
    });
    const leader = lot?.status === LotStatus.IN_AUCTION ? lot.currentWinningTeamId : null;
    const v = votesFor(roomId, status.lotId);
    const others = connected.filter((id) => id !== leader);
    // In a practice auction an AI team holding the highest bid gets him when the timer runs out,
    // not the moment the person passes: until then the person can still bid.
    const personStillCanBid =
      leader !== null &&
      aiTeamIds.has(leader) &&
      connected.some((id) => !aiTeamIds.has(id) && !status.fullTeamIds.includes(id));
    if (
      leader &&
      !personStillCanBid &&
      [leader, ...others].some((id) => v.skip.has(id)) &&
      others.every((id) => status.skip.teamIds.includes(id))
    ) {
      // Nothing is sold if a new bid (checked again once placed), the timer or a pause got there first.
      await closeNow(io, roomId, status.lotId, leader, 'SKIP_VOTES');
      return status;
    }
    // Nothing to wait for when no other team could place the next bid: he is sold to the
    // highest bidder now, or, with no bid, nobody can afford him and he goes unsold now.
    if (lot?.status === LotStatus.IN_AUCTION && (await nobodyElseCanBid(roomId, status.lotId, leader))) {
      await closeNow(io, roomId, status.lotId, leader, leader ? 'NOBODY_CAN_OUTBID' : 'NOBODY_CAN_AFFORD');
      return status;
    }
  }

  // Skip: every connected team voted to skip the player on the block and nobody has bid on him
  // (with a bid, the rule above sells him) -> closed unsold. A bid landing meanwhile stops the
  // close, and the votes checked after that bid sell him to the bidder.
  if (status.lotId && status.skip.yes === status.skip.needed && auction.status === AuctionStatus.LOT_ACTIVE && !auction.isPaused) {
    const lot = await prisma.auctionLot.findUnique({ where: { id: status.lotId }, select: { status: true } });
    if (lot?.status !== LotStatus.IN_AUCTION) return status;
    let adv: AdvanceResult;
    try {
      adv = await advanceAuction(roomId, { skipCurrentLot: true, expectedLotId: status.lotId, unlessBid: true });
    } catch (err) {
      if (!(err instanceof AuctionStateError)) throw err;
      // The timer moved on, the auction was paused or a team bid meanwhile: nothing to skip.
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
