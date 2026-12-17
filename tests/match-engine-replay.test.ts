import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { parseCatalogCsv, CATALOG_CSV_PATH } from '../src/modules/players/csv-catalog';
import { FORMATIONS_MAP } from '../src/modules/lineup/formation.service';
import { enginePlayerInputs, lineupStrength } from '../src/modules/simulation/rating-inputs';
import { simulateFootballMatch, SimTeamInput } from '../src/modules/simulation/match-engine.service';
import type { MatchSimulationResult } from '../src/modules/simulation/types';
import { liveStateAt, replayDurationMs, clockLabel } from '../src/modules/simulation/replay-playback';

/**
 * The event-based match engine and its replay, with elevens drawn from the player catalog file.
 * Pure engine tests: no database.
 */

type CatalogPlayer = ReturnType<typeof parseCatalogCsv>['players'][number];
type FormationKey = keyof typeof FORMATIONS_MAP;

let catalog: CatalogPlayer[] = [];
const FORMATION_KEYS = Object.keys(FORMATIONS_MAP) as FormationKey[];

/** Small seeded generator so the elevens are the same on every run. */
function lcg(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

/** An eleven for `formation`, each slot filled by a player whose rating there is within `band`. */
function buildTeam(id: string, formation: FormationKey, rnd: () => number, band: [number, number] = [86, 200]): SimTeamInput {
  const used = new Set<string>();
  const placed = FORMATIONS_MAP[formation].slots.map((slot) => {
    const field = `rating${slot.assignedPosition}` as keyof CatalogPlayer;
    const rating = (p: CatalogPlayer) => p[field] as number;
    let pool = catalog.filter((p) => !used.has(p.id!) && rating(p) >= band[0] && rating(p) <= band[1]);
    if (pool.length === 0) pool = catalog.filter((p) => !used.has(p.id!) && rating(p) > 80);
    const player = pool[Math.floor(rnd() * pool.length)];
    used.add(player.id!);
    return { slot, player };
  });
  // The catalog rows carry every rating the engine reads; the casts only bridge optional fields.
  const strength = lineupStrength(placed as Parameters<typeof lineupStrength>[0]);
  return {
    id,
    name: `${id} FC`,
    formation,
    ...strength,
    players: placed.map(({ slot, player }) => ({
      id: `${id}-${player.id}`,
      name: player.name,
      ...enginePlayerInputs(player as Parameters<typeof enginePlayerInputs>[0], slot.assignedPosition),
      primaryPosition: player.primaryPosition,
      assignedPosition: slot.assignedPosition,
      isGoalkeeper: slot.isGoalkeeper,
      pitchX: slot.pitchCoordinateX,
      pitchY: slot.pitchCoordinateY,
    })),
  };
}

const lineOf = (position: string) =>
  position === 'GK' ? 'GK' : ['CB', 'LB', 'RB'].includes(position) ? 'DEF' : ['DMF', 'CMF', 'AMF', 'LMF', 'RMF'].includes(position) ? 'MID' : 'FWD';

interface Played {
  home: SimTeamInput;
  away: SimTeamInput;
  result: MatchSimulationResult;
  knockout: boolean;
}

/** `n` matches with varied formations; every fourth one a knockout tie. */
function playMany(n: number, seedPrefix: string): Played[] {
  const rnd = lcg(n * 7 + seedPrefix.length);
  return Array.from({ length: n }, (_, i) => {
    const home = buildTeam(`H${i}`, FORMATION_KEYS[i % 4], rnd);
    const away = buildTeam(`A${i}`, FORMATION_KEYS[(i + 1) % 4], rnd);
    const knockout = i % 4 === 0;
    return { home, away, knockout, result: simulateFootballMatch(home, away, knockout, `${seedPrefix}-${i}`) };
  });
}

const HIDDEN_PLAYER_KEYS = [
  'overallRating', 'performanceCategory', 'keyStats', 'positionRatings', 'slotRating',
  'finishing', 'tackling', 'speed', 'offensiveAwareness', 'gkReflexes', 'ratingGK', 'ratingCB', 'ratingCF',
  'pkTaker', 'captaincy', 'pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical', 'goalkeeperRating',
  'rating', 'heading', 'aggression', 'penalties', 'strength',
];
function findKeys(value: unknown, forbidden: string[], p = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findKeys(v, forbidden, `${p}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [
      ...(forbidden.includes(k) ? [`${p}.${k}`] : []),
      ...findKeys(v, forbidden, `${p}.${k}`),
    ]);
  }
  return [];
}

describe('Match engine — real-football simulation and replay', () => {
  let sample: Played[];

  beforeAll(() => {
    catalog = parseCatalogCsv(readFileSync(path.join(process.cwd(), CATALOG_CSV_PATH), 'utf8')).players;
    expect(catalog.length).toBeGreaterThan(100);
    sample = playMany(400, 'dist');
  }, 60_000); // ~1.5 s alone; slower while other test files run in parallel

  it('spreads goals by line: forwards most, then midfielders, then defenders; keepers almost never', () => {
    const goals: Record<string, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    for (const { home, away, result } of sample) {
      const players = [...home.players, ...away.players];
      for (const e of result.events) {
        if (e.eventType !== 'GOAL' && e.eventType !== 'PENALTY_GOAL') continue;
        goals[lineOf(players.find((p) => p.id === e.playerId)!.assignedPosition)] += 1;
      }
    }
    const total = Object.values(goals).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(500);
    expect(goals.FWD).toBeGreaterThan(goals.MID);
    expect(goals.MID).toBeGreaterThan(goals.DEF);
    expect(goals.FWD / total).toBeGreaterThan(0.5);
    expect(goals.DEF / total).toBeLessThan(0.25);
    expect(goals.GK / total).toBeLessThan(0.01);
  });

  it('does not hand the MVP to goalkeepers: picked from match ratings, mostly attackers', () => {
    const mvp: Record<string, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    for (const { home, away, result } of sample) {
      const players = [...home.players, ...away.players];
      const winner = players.find((p) => p.id === result.mvpPlayerId)!;
      mvp[lineOf(winner.assignedPosition)] += 1;
      // The MVP is the best-rated player of the match.
      const best = Math.max(...result.replay.players.map((s) => s.matchRating));
      expect(result.replay.mvp.matchRating).toBe(best);
      expect(result.replay.mvp.playerId).toBe(result.mvpPlayerId);
    }
    expect(mvp.GK / sample.length).toBeLessThan(0.2);
    expect((mvp.FWD + mvp.MID) / sample.length).toBeGreaterThan(0.5);
  });

  it('produces realistic scorelines and match statistics', () => {
    const n = sample.length;
    const sum = (f: (r: MatchSimulationResult) => number) => sample.reduce((a, { result }) => a + f(result), 0) / n;
    const goals = sum((r) => r.homeScore + r.awayScore);
    const shots = sum((r) => r.statistics.homeShots + r.statistics.awayShots);
    const corners = sum((r) => r.statistics.homeCorners + r.statistics.awayCorners);
    const reds = sum((r) => r.statistics.homeRedCards + r.statistics.awayRedCards);
    expect(goals).toBeGreaterThan(2);
    expect(goals).toBeLessThan(3.4);
    expect(shots).toBeGreaterThan(16);
    expect(shots).toBeLessThan(32);
    expect(corners).toBeGreaterThan(6);
    expect(corners).toBeLessThan(15);
    expect(reds).toBeLessThan(0.4);
    for (const { result } of sample) {
      const s = result.statistics;
      expect(s.homePossession + s.awayPossession).toBe(100);
      expect(s.homePossession).toBeGreaterThanOrEqual(25);
      expect(s.homePossession).toBeLessThanOrEqual(75);
      expect(s.homeShotsOnTarget).toBeLessThanOrEqual(s.homeShots);
      expect(result.homeScore).toBeLessThanOrEqual(s.homeShotsOnTarget);
      expect(result.homeScore + result.awayScore).toBeLessThan(11);
    }
  });

  it('lets the stronger eleven win most of the time, home or away', () => {
    const rnd = lcg(99);
    let wins = 0;
    let losses = 0;
    for (let i = 0; i < 200; i++) {
      const strong = buildTeam(`S${i}`, 'F_433', rnd, [100, 200]);
      const weak = buildTeam(`W${i}`, 'F_433', rnd, [86, 94]);
      const strongHome = i % 2 === 0;
      const r = strongHome ? simulateFootballMatch(strong, weak, false, `s${i}`) : simulateFootballMatch(weak, strong, false, `s${i}`);
      const [mine, theirs] = strongHome ? [r.homeScore, r.awayScore] : [r.awayScore, r.homeScore];
      if (mine > theirs) wins += 1;
      if (mine < theirs) losses += 1;
    }
    expect(wins / 200).toBeGreaterThan(0.7);
    expect(losses / 200).toBeLessThan(0.12);
  });

  it('never repeats a commentary line or template within a match, and varies across matches', () => {
    const openings = new Set<string>();
    const allShapes = new Set<string>();
    for (const { home, away, result, knockout } of sample) {
      const texts = result.replay.entries.filter((e) => e.text).map((e) => e.text!);
      expect(texts.length).toBeGreaterThan(30);
      expect(new Set(texts).size).toBe(texts.length);

      // Template shape: names and numbers taken out.
      const names = [home.name, away.name, ...home.players.map((p) => p.name), ...away.players.map((p) => p.name)].sort(
        (a, b) => b.length - a.length
      );
      const shape = (t: string) => names.reduce((s, n) => s.split(n).join('{n}'), t).replace(/\d+/g, '#');
      const shapes = texts.map(shape);
      if (!knockout) expect(new Set(shapes).size).toBe(shapes.length);
      shapes.forEach((s) => allShapes.add(s));
      openings.add(shapes[0]);
    }
    expect(openings.size).toBeGreaterThanOrEqual(5);
    expect(allShapes.size).toBeGreaterThan(400);
  });

  it('is deterministic for a seed and varies with the seed', () => {
    const rnd = lcg(5);
    const home = buildTeam('DH', 'F_4231', rnd);
    const away = buildTeam('DA', 'F_352', rnd);
    const a = simulateFootballMatch(home, away, true, 'fixed-seed');
    const b = simulateFootballMatch(home, away, true, 'fixed-seed');
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const c = simulateFootballMatch(home, away, true, 'other-seed');
    expect(JSON.stringify(c.replay.entries)).not.toBe(JSON.stringify(a.replay.entries));
  });

  it('keeps the replay consistent with the saved result and statistics', () => {
    for (const { result } of sample) {
      const { replay, statistics: s } = result;
      const ts = replay.entries.map((e) => e.t);
      expect(ts).toEqual([...ts].sort((x, y) => x - y));
      expect(replay.score).toEqual([result.homeScore, result.awayScore]);
      expect(replay.entries[replay.entries.length - 1].score).toEqual(replay.score);

      // Played back to the end, the running counters equal the final stats panel.
      const end = liveStateAt(replay, Number.POSITIVE_INFINITY);
      expect(end.score).toEqual(replay.score);
      for (const side of ['home', 'away'] as const) {
        const { shots, onTarget, corners, fouls, offsides, yellow, red, saves } = replay.stats[side];
        expect(end[side]).toEqual({ shots, onTarget, corners, fouls, offsides, yellow, red, saves });
      }
      expect(replay.stats.home.shots).toBe(s.homeShots);
      expect(replay.stats.away.onTarget).toBe(s.awayShotsOnTarget);
      expect(replay.stats.home.possession).toBe(s.homePossession);

      // Goals in the replay match the saved goal events, and both match the score.
      const scored = (side: 'home' | 'away') =>
        replay.entries.filter((e) => e.side === side && (e.kind === 'GOAL' || e.kind === 'PENALTY_GOAL')).length;
      expect([scored('home'), scored('away')]).toEqual(replay.score);
      const goalEvents = result.events.filter((e) => e.eventType === 'GOAL' || e.eventType === 'PENALTY_GOAL');
      expect(goalEvents).toHaveLength(result.homeScore + result.awayScore);
      for (const g of goalEvents) expect(g.assistPlayerId).not.toBe(g.playerId);
    }
  });

  it('plays knockout draws through extra time to penalties; shoot-out kicks are not goals', () => {
    const ties = sample.filter((m) => m.knockout);
    let wentToExtra = 0;
    let wentToPens = 0;
    for (const { result } of ties) {
      expect(result.homeScore !== result.awayScore || result.homePenaltyScore !== null).toBe(true);
      const periods = result.replay.periods.map((p) => p.period);
      if (periods.includes(3)) {
        wentToExtra += 1;
        expect(periods).toEqual(periods.includes(5) ? [1, 2, 3, 4, 5] : [1, 2, 3, 4]);
      }
      if (result.homePenaltyScore !== null) {
        wentToPens += 1;
        expect(result.homeScore).toBe(result.awayScore);
        expect(result.homePenaltyScore).not.toBe(result.awayPenaltyScore);
        expect(result.replay.pens).toEqual([result.homePenaltyScore, result.awayPenaltyScore]);
        expect(clockLabel(result.replay, result.replay.entries[result.replay.entries.length - 1].t)).toBe('PENS');
      }
    }
    expect(wentToExtra).toBeGreaterThan(0);
    expect(wentToPens).toBeGreaterThan(0);
    // League matches stop at full time, draws included.
    for (const { result } of sample.filter((m) => !m.knockout)) {
      expect(result.replay.periods.map((p) => p.period)).toEqual([1, 2]);
      expect(result.homePenaltyScore).toBeNull();
    }
  });

  it('replays a 90-minute match in about 40 seconds at normal speed', () => {
    const league = sample.find((m) => !m.knockout)!.result.replay;
    const ms = replayDurationMs(league);
    expect(ms).toBeGreaterThan(36_000);
    expect(ms).toBeLessThan(46_000);
  });

  it('keeps player ratings out of the replay sent to the pages', () => {
    for (const { result } of sample.slice(0, 40)) {
      expect(findKeys(JSON.parse(JSON.stringify(result.replay)), HIDDEN_PLAYER_KEYS)).toEqual([]);
    }
  });
});
