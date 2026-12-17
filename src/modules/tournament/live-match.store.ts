import type { LiveMatchItem, MatchReplay } from '@/modules/simulation/replay-types';

/**
 * The match each room's tournament is playing right now: kicked off and shown to every page,
 * its result saved only at full time. Kept in memory on globalThis, shared by the socket server
 * and the route handlers. A restart loses it, and the match is then kicked off again (same seed,
 * same result).
 */

interface LiveEntry {
  kickoffAtMs: number;
  item: Omit<LiveMatchItem, 'elapsedMs' | 'kickoffAt'>;
}

const g = globalThis as unknown as { __liveMatches?: Map<string, LiveEntry> };
const live = (g.__liveMatches ??= new Map<string, LiveEntry>());

export function setLiveMatch(
  roomId: string,
  match: Omit<LiveMatchItem, 'elapsedMs' | 'kickoffAt' | 'replay'>,
  replay: MatchReplay,
  kickoffAtMs: number = Date.now()
): LiveMatchItem {
  live.set(roomId, { kickoffAtMs, item: { ...match, replay } });
  return getLiveMatch(roomId)!;
}

export function getLiveMatch(roomId: string): LiveMatchItem | null {
  const entry = live.get(roomId);
  if (!entry) return null;
  return {
    ...entry.item,
    kickoffAt: new Date(entry.kickoffAtMs).toISOString(),
    elapsedMs: Math.max(0, Date.now() - entry.kickoffAtMs),
  };
}

/** Ends the room's live match (only that match, when one is named). */
export function clearLiveMatch(roomId: string, matchId?: string) {
  const entry = live.get(roomId);
  if (entry && (!matchId || entry.item.matchId === matchId)) live.delete(roomId);
}
