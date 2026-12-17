import { Formation, PlayerPosition, Prisma } from '@prisma/client';
import { FORMATIONS_MAP } from '../lineup/formation.service';

/**
 * Squad position logic shared by pool generation, the auction bidding rules and the
 * auction screen: can a squad field a legal eleven, what is it missing, and which
 * players does the room still need for every team to field one.
 *
 * Squad planning counts a player only at his natural positions: his Best Fit (primary) and his
 * second position (within a few points of his overall), goalkeepers in goal only. The eleven a
 * team submits may also play people out of position at their lower rating there
 * (formation.service isSlotCompatible), but the auction makes sure every team can field a
 * natural eleven.
 */

/** The minimum a player needs for squad-position checks. */
export interface PositionedPlayer {
  id: string;
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
}

/** A team may hold at most this many goalkeepers (primary position GK). */
export const MAX_GOALKEEPERS_PER_TEAM = 2;

/**
 * The goalkeeper and back four of the default 4-3-3 (and of 4-4-2 and 4-2-3-1). They are also
 * the scarcest positions in the catalog, so the auction protects them for teams that do not
 * have them yet.
 */
export const CORE_POSITIONS: PlayerPosition[] = [
  PlayerPosition.GK,
  PlayerPosition.LB,
  PlayerPosition.RB,
  PlayerPosition.CB,
  PlayerPosition.CB,
];

/**
 * Positions a generated pool guarantees for EACH team, in priority order. Every team's
 * first tier is filled before any team's second tier, so a short catalog shortens the
 * least important tier first.
 *  1. what every formation needs;
 *  2. the rest of a 4-3-3, so each team can complete at least one formation;
 *  3. a second goalkeeper and a third centre-back.
 */
export const POOL_GUARANTEE_TIERS: PlayerPosition[][] = [
  CORE_POSITIONS,
  [PlayerPosition.DMF, PlayerPosition.CMF, PlayerPosition.CMF, PlayerPosition.LWF, PlayerPosition.RWF, PlayerPosition.CF],
  [PlayerPosition.GK, PlayerPosition.CB],
];

/** Extra pool players per team beyond the squad target, so the last places are contested too. */
export const POOL_SPARE_PER_TEAM = 2;

/** Guaranteed pool positions for `teams` teams (tiers in priority order, all teams per tier). */
export function guaranteedPoolPositions(teams: number, tiers: PlayerPosition[][] = POOL_GUARANTEE_TIERS): PlayerPosition[] {
  const out: PlayerPosition[] = [];
  for (const tier of tiers) {
    for (let t = 0; t < teams; t++) out.push(...tier);
  }
  return out;
}

/** Positions that give one complete eleven (4-3-3) per team: tiers 1 and 2. */
export function elevenPerTeamPositions(teams: number): PlayerPosition[] {
  return guaranteedPoolPositions(teams, POOL_GUARANTEE_TIERS.slice(0, 2));
}

export function isGoalkeeper(p: Pick<PositionedPlayer, 'primaryPosition'>): boolean {
  return p.primaryPosition === PlayerPosition.GK;
}

/** Same eligibility as a lineup slot. */
export function canPlayPosition(p: PositionedPlayer, position: PlayerPosition): boolean {
  if (position === PlayerPosition.GK) {
    return p.primaryPosition === PlayerPosition.GK || p.secondaryPosition === PlayerPosition.GK;
  }
  if (p.primaryPosition === PlayerPosition.GK) return false;
  return p.primaryPosition === position || p.secondaryPosition === position;
}

const FORMATION_POSITIONS: Array<{ formation: Formation; code: string; positions: PlayerPosition[] }> =
  Object.values(FORMATIONS_MAP).map((f) => ({
    formation: f.id,
    code: f.code,
    positions: f.slots.map((s) => s.assignedPosition),
  }));

export interface PositionAssignment {
  /** Slots filled by `own` players (the most possible). */
  ownFilled: number;
  /** Slots filled in total, using `extra` players only where `own` cannot help. */
  filled: number;
  /** Slots `own` could not fill (before any extra player is used). */
  ownUnfilled: PlayerPosition[];
  /** Slots that ended up with an `extra` player: what `own` is missing, in a fillable way. */
  fromExtra: PlayerPosition[];
  /** Slots nobody could fill. */
  unfilled: PlayerPosition[];
}

/**
 * Maximum assignment of `positions` (one player per slot) by augmenting paths. `own`
 * players are placed first; `extra` players are then added only for slots `own` cannot
 * fill. Augmenting never unassigns a player, so `own` keeps its maximum.
 */
export function assignPositions(
  positions: PlayerPosition[],
  own: PositionedPlayer[],
  extra: PositionedPlayer[] = []
): PositionAssignment {
  const players = own.length ? (extra.length ? [...own, ...extra] : own) : extra;
  const ownCount = own.length;
  const ownCands: number[][] = positions.map((pos) => {
    const c: number[] = [];
    for (let i = 0; i < ownCount; i++) if (canPlayPosition(own[i], pos)) c.push(i);
    return c;
  });
  const slotToPlayer = new Array<number>(positions.length).fill(-1);
  const playerToSlot = new Array<number>(players.length).fill(-1);

  const augment = (slot: number, cands: number[][], seen: Uint8Array): boolean => {
    for (const p of cands[slot]) {
      if (seen[p]) continue;
      seen[p] = 1;
      const holder = playerToSlot[p];
      if (holder === -1 || augment(holder, cands, seen)) {
        slotToPlayer[slot] = p;
        playerToSlot[p] = slot;
        return true;
      }
    }
    return false;
  };

  for (let s = 0; s < positions.length; s++) augment(s, ownCands, new Uint8Array(players.length));
  const ownUnfilled = positions.filter((_, s) => slotToPlayer[s] === -1);
  const ownFilled = positions.length - ownUnfilled.length;

  if (extra.length && ownUnfilled.length) {
    const allCands: number[][] = positions.map((pos, s) => {
      const c = [...ownCands[s]];
      for (let i = 0; i < extra.length; i++) if (canPlayPosition(extra[i], pos)) c.push(ownCount + i);
      return c;
    });
    for (let s = 0; s < positions.length; s++) {
      if (slotToPlayer[s] === -1) augment(s, allCands, new Uint8Array(players.length));
    }
  }

  return {
    ownFilled,
    filled: positions.filter((_, s) => slotToPlayer[s] !== -1).length,
    ownUnfilled,
    fromExtra: positions.filter((_, s) => slotToPlayer[s] >= ownCount),
    unfilled: positions.filter((_, s) => slotToPlayer[s] === -1),
  };
}

export interface SquadCompletion {
  /** Formations (of 12) the squad can already field. */
  formationsReady: number;
  /** Cheapest legal eleven to complete with `available` players, or null if none can be completed. */
  best: { formation: Formation; code: string; additions: number; missing: PlayerPosition[] } | null;
  /** Formation the squad is closest to on its own (used when nothing can be completed). */
  closest: { formation: Formation; code: string; missing: PlayerPosition[] };
}

/** How a squad stands against the 12 formations, completing it from `available` players. */
export function squadCompletion(squad: PositionedPlayer[], available: PositionedPlayer[]): SquadCompletion {
  let formationsReady = 0;
  let best: SquadCompletion['best'] = null;
  let closest: SquadCompletion['closest'] | null = null;
  let closestFilled = -1;
  for (const f of FORMATION_POSITIONS) {
    const r = assignPositions(f.positions, squad, available);
    if (r.ownFilled === f.positions.length) formationsReady++;
    if (r.ownFilled > closestFilled) {
      closestFilled = r.ownFilled;
      closest = { formation: f.formation, code: f.code, missing: r.ownUnfilled };
    }
    if (r.filled < f.positions.length) continue;
    const additions = f.positions.length - r.ownFilled;
    if (!best || additions < best.additions) {
      best = { formation: f.formation, code: f.code, additions, missing: r.fromExtra };
    }
  }
  return { formationsReady, best, closest: closest! };
}

const INFEASIBLE = 1e6;

/**
 * Minimum-cost assignment of every row to a distinct column (rows <= columns), Hungarian
 * method with potentials. Returns the column per row, or null when some row can only be
 * placed at an INFEASIBLE cost.
 */
function minCostAssignment(cost: number[][]): number[] | null {
  const n = cost.length;
  const m = n ? cost[0].length : 0;
  if (n === 0) return [];
  if (m < n) return null;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(m + 1).fill(0);
  const p = new Array<number>(m + 1).fill(0);
  const way = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(m + 1).fill(Infinity);
    const used = new Array<boolean>(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const assign = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) assign[p[j] - 1] = j - 1;
  for (let i = 0; i < n; i++) if (assign[i] < 0 || cost[i][assign[i]] >= INFEASIBLE) return null;
  return assign;
}

/**
 * The strongest assignment of players to a formation's slots: as many slots filled as
 * possible, then the highest total rating (exact, by minimum-cost assignment; each slot
 * may also stay empty at a cost higher than any rating difference). Returns the index of
 * the player in each slot, -1 for an empty slot. A player's rating in a slot is `ratingAt`
 * (null: he cannot play it); by default his `rating` at his natural positions only.
 */
export function bestAssignment<P extends PositionedPlayer & { rating: number }>(
  positions: PlayerPosition[],
  players: P[],
  ratingAt: (player: P, position: PlayerPosition) => number | null = (p, pos) => (canPlayPosition(p, pos) ? p.rating : null)
): { slotPlayer: number[]; filled: number; totalRating: number } {
  const FILLED_BASE = 1000; // a filled slot costs FILLED_BASE - rating (ratings are below 200)
  const EMPTY = 100 * FILLED_BASE; // dearer than any combination of filled slots
  const ratings = positions.map((pos) => players.map((p) => ratingAt(p, pos)));
  const cost = positions.map((_, s) => [
    ...ratings[s].map((r) => (r === null ? INFEASIBLE : FILLED_BASE - r)),
    ...positions.map(() => EMPTY), // one "leave empty" option per slot
  ]);
  const assign = minCostAssignment(cost)!;
  const slotPlayer = assign.map((col) => (col < players.length ? col : -1));
  const totalRating = slotPlayer.reduce((sum, i, s) => (i >= 0 ? sum + (ratings[s][i] ?? 0) : sum), 0);
  return { slotPlayer, filled: slotPlayer.filter((i) => i >= 0).length, totalRating };
}

export interface PricedPlayer extends PositionedPlayer {
  /** Price the player will next be offered at. */
  price: number;
}

export interface CompletionPlan {
  /** Total money needed: the players for the missing positions plus any extra purchases. */
  cost: number;
  /** Players to buy for the missing positions. */
  additions: number;
  /** The missing positions those players fill. */
  missing: PlayerPosition[];
  formation: string;
}

/**
 * The cheapest way to complete a legal eleven: for each formation, the squad's players
 * (free) and `available` players (at their price) are assigned to the eleven slots at
 * minimum cost; then the cheapest other available players are added until at least
 * `minPurchases` players are bought in total (the room's protected squad size). Returns
 * the cheapest formation's plan, or null when no formation can be completed.
 */
export function cheapestCompletion(
  squad: PositionedPlayer[],
  available: PricedPlayer[],
  minPurchases = 0
): CompletionPlan | null {
  const players: Array<PositionedPlayer & { price: number }> = [
    ...squad.map((p) => ({ ...p, price: 0 })),
    ...available,
  ];
  const byPrice = [...available].sort((a, b) => a.price - b.price);
  let best: CompletionPlan | null = null;
  for (const f of FORMATION_POSITIONS) {
    if (players.length < f.positions.length) break;
    const cost = f.positions.map((pos) => players.map((p) => (canPlayPosition(p, pos) ? p.price : INFEASIBLE)));
    const assign = minCostAssignment(cost);
    if (!assign) continue;
    const bought = new Set<string>();
    const missing: PlayerPosition[] = [];
    let total = 0;
    assign.forEach((col, slot) => {
      if (col >= squad.length) {
        bought.add(players[col].id);
        missing.push(f.positions[slot]);
        total += players[col].price;
      }
    });
    // Fewer players left than the protected squad size needs: count all of them (the
    // existing count reserve already reports that shortage).
    let extra = Math.max(0, minPurchases - bought.size);
    for (const p of byPrice) {
      if (extra <= 0) break;
      if (bought.has(p.id)) continue;
      total += p.price;
      extra--;
    }
    total = Math.round(total * 100) / 100;
    if (!best || total < best.cost || (total === best.cost && missing.length < best.additions)) {
      best = { cost: total, additions: missing.length, missing, formation: f.code };
    }
  }
  return best;
}

/** Core positions (GK, LB, RB, CB, CB) the squad cannot cover yet. */
export function missingCorePositions(squad: PositionedPlayer[]): PlayerPosition[] {
  return assignPositions(CORE_POSITIONS, squad).ownUnfilled;
}

export interface SquadNeeds {
  canFieldEleven: boolean;
  /** Formations (of 12) the squad can already field. */
  formationsReady: number;
  /** What to buy for the closest legal eleven (empty when it can already field one). */
  missingPositions: PlayerPosition[];
  /** The formation those missing positions complete. */
  closestFormation: string | null;
  /** False when the players left in the auction cannot complete any formation for this squad. */
  completableFromPool: boolean;
}

export function describeSquadNeeds(squad: PositionedPlayer[], available: PositionedPlayer[]): SquadNeeds {
  const c = squadCompletion(squad, available);
  if (c.formationsReady > 0) {
    return { canFieldEleven: true, formationsReady: c.formationsReady, missingPositions: [], closestFormation: null, completableFromPool: true };
  }
  const target = c.best ?? c.closest;
  return {
    canFieldEleven: false,
    formationsReady: 0,
    missingPositions: target.missing,
    closestFormation: target.code,
    completableFromPool: c.best !== null,
  };
}

const POSITION_NAMES: Record<PlayerPosition, [string, string]> = {
  GK: ['goalkeeper', 'goalkeepers'],
  LB: ['left-back', 'left-backs'],
  RB: ['right-back', 'right-backs'],
  CB: ['centre-back', 'centre-backs'],
  DMF: ['defensive midfielder', 'defensive midfielders'],
  CMF: ['central midfielder', 'central midfielders'],
  AMF: ['attacking midfielder', 'attacking midfielders'],
  LMF: ['left midfielder', 'left midfielders'],
  RMF: ['right midfielder', 'right midfielders'],
  LWF: ['left wing forward', 'left wing forwards'],
  RWF: ['right wing forward', 'right wing forwards'],
  SS: ['second striker', 'second strikers'],
  CF: ['centre forward', 'centre forwards'],
};

export function positionName(position: PlayerPosition): string {
  return POSITION_NAMES[position][0];
}

/** "a left-back, an attacking midfielder and 2 centre-backs" */
export function describePositions(positions: PlayerPosition[]): string {
  const counts = new Map<PlayerPosition, number>();
  for (const p of positions) counts.set(p, (counts.get(p) ?? 0) + 1);
  const parts = Array.from(counts.entries()).map(([p, n]) => {
    if (n > 1) return `${n} ${POSITION_NAMES[p][1]}`;
    const name = POSITION_NAMES[p][0];
    return `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
  });
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export interface PositionRuleInput {
  player: PositionedPlayer & { name: string };
  teamId: string;
  /** Current squad of every team in the room (including the bidding team). */
  squads: Map<string, PositionedPlayer[]>;
  /** Pool players nobody owns yet (the lot's player is added if missing). */
  available: PositionedPlayer[];
  /** Squad size cap the room enforces. */
  maxSlots: number;
}

/**
 * The squad-position bidding rules. Returns why `teamId` may not buy `player`, or null.
 * Rules 2 and 3 only refuse a purchase that makes things worse: one that takes away a
 * team's ability to field a legal eleven which it still had before the purchase.
 *  1. No more than MAX_GOALKEEPERS_PER_TEAM goalkeepers.
 *  2. A team's last free places are kept for the positions it is missing.
 *  3. A team may not take one of the last players who can cover another team's missing
 *     core position (GK, LB, RB, CB) unless it needs that player for its own core.
 */
export function positionRuleViolation(input: PositionRuleInput): string | null {
  const { player, teamId, squads, maxSlots } = input;
  const available = input.available.some((p) => p.id === player.id) ? input.available : [...input.available, player];
  const mine = squads.get(teamId) ?? [];

  // 1. Goalkeeper limit
  if (isGoalkeeper(player) && mine.filter(isGoalkeeper).length >= MAX_GOALKEEPERS_PER_TEAM) {
    return `Your squad already has ${MAX_GOALKEEPERS_PER_TEAM} goalkeepers, the most a team may hold.`;
  }

  const rest = available.filter((p) => p.id !== player.id);
  const mineAfter = [...mine, player];

  // 2. Keep the last free places for missing positions
  const placesBefore = maxSlots - mine.length;
  const placesAfter = placesBefore - 1;
  const before = squadCompletion(mine, available).best;
  const after = squadCompletion(mineAfter, rest).best;
  const okBefore = before !== null && before.additions <= placesBefore;
  const okAfter = after !== null && after.additions <= placesAfter;
  if (okBefore && !okAfter) {
    return `You have ${placesBefore} squad place${placesBefore === 1 ? '' : 's'} left and still need ${describePositions(before!.missing)} to field a legal eleven, so you cannot use a place on ${player.name}.`;
  }

  // 3. Do not take another team's last chance at a core position
  const helpsMyCore = missingCorePositions(mineAfter).length < missingCorePositions(mine).length;
  if (!helpsMyCore) {
    const demand: PlayerPosition[] = [];
    for (const [otherId, squad] of Array.from(squads.entries())) {
      if (otherId === teamId || squad.length >= maxSlots) continue;
      demand.push(...missingCorePositions(squad));
    }
    const fillsDemand = demand.some((pos) => canPlayPosition(player, pos));
    if (fillsDemand) {
      const coveredBefore = assignPositions(demand, available).ownFilled;
      const coveredAfter = assignPositions(demand, rest).ownFilled;
      if (coveredAfter < coveredBefore) {
        const positions = Array.from(new Set(demand.filter((pos) => canPlayPosition(player, pos))));
        return `${player.name} is one of the last players who can play ${positions.map(positionName).join(' or ')} for teams that still need one, and your squad already has that position covered.`;
      }
    }
  }
  return null;
}

/** Squads of every team in the room and the pool players nobody owns yet. */
export async function loadRoomPositionState(client: Prisma.TransactionClient, roomId: string) {
  const select = { id: true, primaryPosition: true, secondaryPosition: true } as const;
  const teams = await client.team.findMany({
    where: { roomId },
    select: { id: true, squad: { select: { player: { select } } } },
  });
  const pool = await client.roomAuctionPlayer.findMany({ where: { roomId }, select: { player: { select } } });
  const squads = new Map<string, PositionedPlayer[]>(teams.map((t) => [t.id, t.squad.map((s) => s.player)]));
  const owned = new Set(teams.flatMap((t) => t.squad.map((s) => s.player.id)));
  const available = pool.map((p) => p.player).filter((p) => !owned.has(p.id));
  return { squads, available };
}
