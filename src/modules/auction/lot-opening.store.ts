/**
 * The auction's first lot is presented as soon as the auction starts, but bidding on it opens
 * only once every connected manager has arrived on the auction screen (or after the arrival
 * barrier's maximum wait): until then it is held, then it opens at one `startsAt` for everyone.
 * Kept in memory on globalThis (shared by the socket server and the API routes); after a restart
 * the lot simply runs on its stored deadline.
 */
interface Opening {
  lotId: string;
  /** When bidding opens (ms since epoch); null while the room is still waiting for arrivals. */
  opensAt: number | null;
}

const g = globalThis as unknown as { __lotOpenings?: Map<string, Opening> };
const openings = (g.__lotOpenings ??= new Map<string, Opening>());

/** The lot is on the block but closed to bids until the room's managers have arrived. */
export function holdLot(roomId: string, lotId: string) {
  openings.set(roomId, { lotId, opensAt: null });
}

/** Bidding on the held lot opens at `opensAt`. */
export function openLotAt(roomId: string, lotId: string, opensAt: number) {
  openings.set(roomId, { lotId, opensAt });
}

export function clearLotOpening(roomId: string) {
  openings.delete(roomId);
}

export interface LotOpening {
  /** Still waiting for managers to arrive: no opening time yet. */
  waiting: boolean;
  /** When bidding opens (server time, ISO), once known. */
  startsAt: string | null;
}

/** Whether bidding on `lotId` has yet to open (null: it is open, or was never held). */
export function lotOpening(roomId: string, lotId: string | null | undefined, now = Date.now()): LotOpening | null {
  const o = openings.get(roomId);
  if (!o || !lotId || o.lotId !== lotId) return null;
  if (o.opensAt !== null && o.opensAt <= now) return null;
  return { waiting: o.opensAt === null, startsAt: o.opensAt === null ? null : new Date(o.opensAt).toISOString() };
}
