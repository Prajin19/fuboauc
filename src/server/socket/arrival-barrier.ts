import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '@/lib/prisma';

/**
 * The arrival barrier, shared by the two phase changes that start something live: the auction
 * (its first lot) and the tournament (its first match). When the phase changes, every page of
 * the room moves to the new screen and, once that screen has loaded, says so (`room:arrived`).
 * The barrier releases when every team with a member on one of the room's pages has arrived, or
 * after arrivalTimings.maxWaitMs: a team whose managers are not connected never holds the room
 * up, and one that disconnects while the room waits stops counting (one still connected but
 * between two of the room's pages, moving to the new screen, still counts). One barrier per room.
 */
export type BarrierPhase = 'AUCTION' | 'SIMULATION';

/**
 * maxWaitMs: the longest the room waits for its managers (0: no barrier at all, the phase starts
 * at once as it used to; the test suite's default). leadMs: once released, how long before the
 * start, so every screen shows the same start moment.
 */
export const arrivalTimings = {
  maxWaitMs: Number(process.env.ARRIVAL_BARRIER_MAX_WAIT_MS ?? 15_000),
  leadMs: Number(process.env.ARRIVAL_BARRIER_LEAD_MS ?? 2_000),
};

export function arrivalBarrierEnabled() {
  return arrivalTimings.maxWaitMs > 0;
}

/** What the room's pages are told while it waits (and once more, done, when it stops waiting). */
export interface ArrivalStatus {
  roomId: string;
  phase: BarrierPhase;
  arrived: number;
  expected: number;
  /** The latest the room waits until (server time). */
  waitUntil: string;
  done: boolean;
}

interface Barrier {
  phase: BarrierPhase;
  waitUntil: number;
  timer: NodeJS.Timeout;
  onRelease: (timedOut: boolean) => void;
  done: boolean;
  /** Teams that arrived on this phase's screen. */
  arrived: Set<string>;
  /** Teams seen on the room's pages while it waits. */
  seen: Set<string>;
}

const g = globalThis as unknown as { __arrivalBarriers?: Map<string, Barrier> };
const barriers = (g.__arrivalBarriers ??= new Map<string, Barrier>());

/** Every channel a page of the room is in: a member in any of them is on the room's screens. */
export const roomPageChannels = (roomId: string) => [
  `room:${roomId}`,
  `auction:${roomId}`,
  `room_trading:${roomId}`,
  `room:${roomId}:tournament`,
];

/** Teams with a member (or their captain) on one of the room's pages now. */
export async function connectedTeamIds(io: SocketIOServer, roomId: string): Promise<Set<string>> {
  const [teams, sockets] = await Promise.all([
    prisma.team.findMany({ where: { roomId }, select: { id: true, captainId: true, members: { select: { userId: true } } } }),
    io.in(roomPageChannels(roomId)).fetchSockets(),
  ]);
  const online = new Set(sockets.map((s) => (s.data as any)?.auth?.userId).filter(Boolean));
  return new Set(teams.filter((t) => online.has(t.captainId) || t.members.some((m) => online.has(m.userId))).map((t) => t.id));
}

/** Whether the room is waiting for its managers (for `phase`, if given). */
export function arrivalBarrierPending(roomId: string, phase?: BarrierPhase): boolean {
  const b = barriers.get(roomId);
  return Boolean(b && !b.done && (!phase || b.phase === phase));
}

/**
 * Starts waiting for the room's managers to arrive on `phase`'s screen; `onRelease` runs once,
 * when they all have or the wait is over. Replaces any barrier the room had.
 */
export function openArrivalBarrier(io: SocketIOServer, roomId: string, phase: BarrierPhase, onRelease: (timedOut: boolean) => void) {
  cancelArrivalBarrier(roomId);
  const waitUntil = Date.now() + arrivalTimings.maxWaitMs;
  const barrier: Barrier = {
    phase,
    waitUntil,
    timer: setTimeout(() => finish(io, roomId, barrier, true), arrivalTimings.maxWaitMs),
    onRelease,
    done: false,
    arrived: new Set(),
    seen: new Set(),
  };
  barriers.set(roomId, barrier);
  void check(io, roomId);
}

export function cancelArrivalBarrier(roomId: string) {
  const b = barriers.get(roomId);
  if (!b) return;
  b.done = true;
  clearTimeout(b.timer);
  barriers.delete(roomId);
}

/** A member's page of `phase` has loaded: their team has arrived. */
export async function noteArrival(io: SocketIOServer, roomId: string, phase: BarrierPhase, userId: string) {
  const b = barriers.get(roomId);
  if (!b || b.done || b.phase !== phase) return;
  // Only a member of one of the room's teams counts (this is also the membership check).
  const team = await prisma.team.findFirst({
    where: { roomId, OR: [{ captainId: userId }, { members: { some: { userId } } }] },
    select: { id: true },
  });
  if (!team) return;
  b.arrived.add(team.id);
  await check(io, roomId);
}

/** Someone left (a page closed, a connection dropped): the rooms waiting may not need them now. */
export function recheckArrivalBarriers(io: SocketIOServer) {
  for (const roomId of Array.from(barriers.keys())) void check(io, roomId);
}

async function check(io: SocketIOServer, roomId: string) {
  const b = barriers.get(roomId);
  if (!b || b.done) return;
  let expected: Set<string>;
  try {
    expected = await expectedTeams(io, roomId, b);
  } catch (err) {
    console.error(`[ArrivalBarrier] Could not check who has arrived in room ${roomId}:`, err);
    return;
  }
  if (b.done || barriers.get(roomId) !== b) return;
  const arrived = Array.from(expected).filter((id) => b.arrived.has(id)).length;
  if (arrived === expected.size) {
    finish(io, roomId, b, false);
    return;
  }
  emitStatus(io, roomId, b, arrived, expected.size);
}

/**
 * The teams the room waits for: those with a member on one of its pages, and those seen there
 * during this wait whose member is still connected (a page change leaves the old page's channels
 * before the new page joins its own).
 */
async function expectedTeams(io: SocketIOServer, roomId: string, b: Barrier): Promise<Set<string>> {
  const [teams, onPages, anywhere] = await Promise.all([
    prisma.team.findMany({ where: { roomId }, select: { id: true, captainId: true, members: { select: { userId: true } } } }),
    io.in(roomPageChannels(roomId)).fetchSockets(),
    io.fetchSockets(),
  ]);
  const users = (list: Array<{ data: unknown }>) => new Set(list.map((s) => (s.data as any)?.auth?.userId).filter(Boolean));
  const page = users(onPages);
  const online = users(anywhere);
  const has = (t: (typeof teams)[number], set: Set<string>) => set.has(t.captainId) || t.members.some((m) => set.has(m.userId));
  const expected = new Set<string>();
  for (const t of teams) {
    if (has(t, page) || (b.seen.has(t.id) && has(t, online))) expected.add(t.id);
  }
  for (const id of Array.from(expected)) b.seen.add(id);
  return expected;
}

function emitStatus(io: SocketIOServer, roomId: string, b: Barrier, arrived: number, expected: number) {
  const status: ArrivalStatus = {
    roomId,
    phase: b.phase,
    arrived,
    expected,
    waitUntil: new Date(b.waitUntil).toISOString(),
    done: b.done,
  };
  io.to(roomPageChannels(roomId)).emit('room:arrivals', status);
}

function finish(io: SocketIOServer, roomId: string, b: Barrier, timedOut: boolean) {
  if (b.done) return;
  b.done = true;
  clearTimeout(b.timer);
  if (barriers.get(roomId) === b) barriers.delete(roomId);
  emitStatus(io, roomId, b, b.arrived.size, b.arrived.size);
  try {
    b.onRelease(timedOut);
  } catch (err) {
    console.error(`[ArrivalBarrier] Release failed for room ${roomId}:`, err);
  }
}
