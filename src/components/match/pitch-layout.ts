import type { MatchReplay, ReplayEntry, ReplaySide } from '@/modules/simulation/replay-types';

/**
 * Where the 22 players stand on the replay pitch at one moment. Home attacks left to right.
 * Each team keeps its lineup shape (from the lineup pitch), pushes up when it has the ball,
 * drops off when it has not, and slides towards the ball; the players in the moment go to the
 * ball. After a goal the scorers celebrate by the corner flag. Coordinates: x 0-100 along the
 * pitch (home goal at 0), y 0-100 across it.
 */

export interface Spot {
  x: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const QUIET_KINDS = new Set(['KICK_OFF', 'SECOND_HALF', 'EXTRA_TIME', 'EXTRA_SECOND_HALF', 'HALF_TIME', 'FULL_TIME', 'EXTRA_HALF_TIME', 'END_EXTRA_TIME']);

/** A player's spot for his team, worked out as if his team attacked left to right. */
function teamSpot(
  p: { x: number; y: number; position: string },
  inPossession: boolean | null,
  ball: [number, number]
): Spot {
  if (p.position === 'GK') return { x: clamp(5 + Math.max(0, ball[0] - 50) * 0.06, 3, 9), y: clamp(50 + (ball[1] - 50) * 0.12, 42, 58) };
  const push = inPossession === null ? 0 : inPossession ? 16 : 4;
  const base = 6 + (p.y - 10) * 0.5 + push;
  return {
    x: clamp(base + (ball[0] - 50) * 0.3, 4, 96),
    y: clamp(6 + p.x * 0.88 + (ball[1] - 50) * 0.12, 4, 96),
  };
}

export function pitchSpots(
  replay: Pick<MatchReplay, 'home' | 'away'>,
  entry: ReplayEntry | null,
  opts: { celebrating?: boolean; sentOff?: Set<string> } = {}
): Record<string, Spot> {
  const ball: [number, number] = entry ? entry.ball : [50, 50];
  const quiet = !entry || QUIET_KINDS.has(entry.kind);
  const spots: Record<string, Spot> = {};

  // Penalty shootout: everyone on the halfway line, the taker at the spot, the keeper on the line.
  if (entry && entry.period === 5) {
    for (const side of ['home', 'away'] as const) {
      replay[side].players.forEach((p, i) => {
        spots[p.id] = { x: side === 'home' ? 48 : 52, y: 30 + i * 4 };
      });
    }
    if (entry.side && entry.player) {
      const defending = entry.side === 'home' ? replay.away : replay.home;
      const keeper = defending.players.find((p) => p.position === 'GK');
      spots[entry.player] = { x: 86, y: 50 };
      if (keeper) spots[keeper.id] = { x: 98, y: 50 };
    }
    return spots;
  }

  for (const side of ['home', 'away'] as const) {
    const inPossession = quiet || !entry?.side ? null : entry.side === side;
    // The away team plays right to left: work it out mirrored.
    const own: [number, number] = side === 'home' ? ball : [100 - ball[0], 100 - ball[1]];
    replay[side].players.forEach((p) => {
      const s = teamSpot(p, inPossession, quiet ? [50, 50] : own);
      spots[p.id] = side === 'home' ? s : { x: 100 - s.x, y: 100 - s.y };
    });
  }

  if (entry && !quiet) {
    const attackDir = entry.side === 'away' ? -1 : 1;
    if (entry.player && spots[entry.player]) {
      const scoring = entry.kind === 'GOAL' || entry.kind === 'PENALTY_GOAL';
      spots[entry.player] = { x: clamp(ball[0] - attackDir * (scoring ? 9 : 2), 2, 98), y: clamp(ball[1] + 2, 2, 98) };
    }
    if (entry.other && spots[entry.other] && entry.other !== entry.player) {
      spots[entry.other] = { x: clamp(ball[0] + attackDir * 2, 2, 98), y: clamp(ball[1] - 3, 2, 98) };
    }
    if (opts.celebrating && entry.side) {
      const team: ReplaySide = entry.side;
      const cornerX = team === 'home' ? 93 : 7;
      const cornerY = ball[1] < 50 ? 9 : 91;
      replay[team].players
        .filter((p) => p.position !== 'GK')
        .forEach((p, i) => {
          spots[p.id] = {
            x: clamp(cornerX - (team === 'home' ? 1 : -1) * (i % 4) * 2.4, 2, 98),
            y: clamp(cornerY + (cornerY < 50 ? 1 : -1) * Math.floor(i / 4) * 3.2, 2, 98),
          };
        });
    }
  }

  // A sent-off player leaves the pitch: off the touchline by the halfway line.
  opts.sentOff?.forEach((id) => {
    if (spots[id]) spots[id] = { x: 50, y: -6 };
  });
  return spots;
}
