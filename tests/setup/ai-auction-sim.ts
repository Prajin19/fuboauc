import { AiPersonality, AuctionMode, Player, PlayerPosition } from '@prisma/client';
import { INITIAL_PLAYER_CATALOG } from '../../src/modules/players/data/players-catalog';
import { calculateBasePrice, calculateUnsoldDiscountedPrice, UNSOLD_RETURN_PRICE } from '../../src/modules/players/rating-pricing';
import { DEFAULT_CATEGORY_WEIGHTS } from '../../src/modules/players/types';
import { createPrng, pickPlayablePool } from '../../src/modules/auction/player-randomization.service';
import { cheapestCompletion, positionRuleViolation, PositionedPlayer } from '../../src/modules/squad/squad-positions';
import { PERSONALITY_ORDER, PERSONALITY_PROFILES, PersonalityProfile } from '../../src/modules/demo/ai-personalities';
import {
  AiPlayer,
  appraise,
  Appraisal,
  AuctionRules,
  buildLotContext,
  decide,
  MarketPlayer,
  nextMinimumBid,
  round2,
  seededRandom,
  squadLimit,
  TeamState,
} from '../../src/modules/demo/ai-strategy';
import { squadStrength } from '../../src/modules/demo/squad-strength';

/**
 * A whole practice auction in memory, without the database: the same pool draw, lot order,
 * Rush price rules, maximum affordable bid and squad-position rules as the engine, with the AI
 * teams deciding through ai-strategy. Bids the engine would refuse are counted, not applied.
 * Used to check that AI teams spend 85-95% of their budget and field a legal eleven.
 */

export interface SimOptions {
  aiTeams: number;
  budget: number;
  seed: number;
  /** The person's team: 'passive' never bids; 'active' bids like a balanced AI team. */
  human?: 'passive' | 'active';
  /** Personalities for the AI teams (default: the demo's order). */
  personalities?: AiPersonality[];
  /** Called after every lot (debugging). */
  onLot?: (line: string) => void;
}

export interface SimTeamResult {
  teamId: string;
  personality: AiPersonality | null;
  spent: number;
  spentShare: number;
  players: number;
  canFieldEleven: boolean;
  score: number;
  /** Primary positions of the squad and money left, for failure messages. */
  squadDesc: string;
}

export interface SimResult {
  teams: SimTeamResult[];
  lots: number;
  bids: number;
  pushes: number;
  jumps: number;
  /** Bids the engine would have refused (must stay 0). */
  refused: string[];
}

export const SIM_RULES: AuctionRules = { mode: AuctionMode.RUSH, bidIncrement: 0.5, minPlayers: 11, squadSize: 15, maxPlayers: 18 };

export function catalogPlayers(): Player[] {
  return INITIAL_PLAYER_CATALOG.map((p) => ({
    id: `player_${p.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
    name: p.name,
    primaryPosition: p.primaryPosition,
    secondaryPosition: p.secondaryPosition ?? null,
    overallRating: p.overallRating,
    performanceCategory: p.performanceCategory,
    basePrice: p.basePrice ?? calculateBasePrice(p.overallRating, p.performanceCategory),
  })) as unknown as Player[];
}

interface SimTeam extends TeamState {
  profile: PersonalityProfile | null;
}

export function simulateDemoAuction(opts: SimOptions): SimResult {
  const rules = SIM_RULES;
  const rand = seededRandom(opts.seed * 7919 + 17);
  const prng = createPrng(`sim_${opts.seed}_${opts.aiTeams}_${opts.budget}`);
  const teamCount = opts.aiTeams + 1;

  // Pool and lot order, as the engine draws them for this many teams.
  const { players } = pickPlayablePool(catalogPlayers(), teamCount, rules.squadSize, DEFAULT_CATEGORY_WEIGHTS, prng);
  const order = [...players];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const info = new Map<string, AiPlayer & { base: number }>(
    order.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        primaryPosition: p.primaryPosition,
        secondaryPosition: p.secondaryPosition,
        rating: p.overallRating,
        catalogPrice: p.basePrice,
        base: p.basePrice,
      },
    ])
  );

  const personalities = opts.personalities ?? Array.from({ length: opts.aiTeams }, (_, i) => PERSONALITY_ORDER[i % PERSONALITY_ORDER.length]);
  const teams: SimTeam[] = [
    {
      teamId: 'human',
      name: 'You',
      purse: opts.budget,
      initialPurse: opts.budget,
      squad: [],
      profile: opts.human === 'active' ? PERSONALITY_PROFILES.BALANCED_SQUAD : null,
    },
    ...personalities.map((pers, i) => ({
      teamId: `ai${i + 1}`,
      name: `AI ${i + 1}`,
      purse: opts.budget,
      initialPurse: opts.budget,
      squad: [] as AiPlayer[],
      profile: PERSONALITY_PROFILES[pers],
    })),
  ];
  const teamNames = Object.fromEntries(teams.map((t) => [t.teamId, t.name]));

  const bought = new Set<string>();
  const lotCount = new Map<string, number>(order.map((p) => [p.id, 1])); // every player has a lot up front
  const wentUnsold = new Set<string>();
  const nextPrice = (id: string) => {
    const p = info.get(id)!;
    if (wentUnsold.has(id)) return UNSOLD_RETURN_PRICE;
    return calculateUnsoldDiscountedPrice(p.base, lotCount.get(id) ?? 0);
  };
  const limit = squadLimit(rules);
  const result: SimResult = { teams: [], lots: 0, bids: 0, pushes: 0, jumps: 0, refused: [] };

  /** calculateMaximumAffordableBid (Rush: reserve for the 11-player minimum), without the database. */
  function maxAffordable(team: SimTeam, lotPlayer: AiPlayer, market: MarketPlayer[]): number {
    const protectedTarget = rules.mode === AuctionMode.RUSH ? rules.minPlayers : rules.squadSize;
    const reserveSlots = Math.max(0, protectedTarget - (team.squad.length + 1));
    const prices = market.map((m) => m.price).sort((a, b) => a - b);
    let reserve = reserveSlots === 0 ? 0 : prices.slice(0, reserveSlots).reduce((s, x) => s + x, 0);
    const completion = cheapestCompletion([...team.squad, lotPlayer], market, reserveSlots);
    if (completion && completion.cost > reserve) reserve = completion.cost;
    return Math.max(0, round2(team.purse - round2(reserve)));
  }

  function runLot(playerId: string, basePrice: number): boolean {
    result.lots++;
    const lotPlayer = info.get(playerId)!;
    const remaining: MarketPlayer[] = order
      .filter((p) => p.id !== playerId && !bought.has(p.id))
      .map((p) => ({ ...info.get(p.id)!, price: nextPrice(p.id) }));
    const ctx = buildLotContext(lotPlayer, basePrice, remaining, teams, rules);
    const squads = new Map<string, PositionedPlayer[]>(teams.map((t) => [t.teamId, t.squad]));
    const available: PositionedPlayer[] = [...remaining, lotPlayer];

    const caps = new Map<string, number>();
    const appraisals = new Map<string, Appraisal>();
    for (const t of teams) {
      if (!t.profile) continue;
      const cap = maxAffordable(t, lotPlayer, remaining);
      caps.set(t.teamId, cap);
      const allowed = positionRuleViolation({ player: { ...lotPlayer }, teamId: t.teamId, squads, available, maxSlots: limit }) === null;
      appraisals.set(
        t.teamId,
        appraise({ ctx, teamId: t.teamId, profile: t.profile, maxAffordableBid: cap, allowed, mood: rand() })
      );
    }

    const state = { basePrice, currentPrice: basePrice, leaderTeamId: null as string | null, hasBids: false };
    const passed = new Set<string>();
    const pushes = new Map<string, number>();
    for (let step = 0; step < 400; step++) {
      const offers: Array<{ teamId: string; amount: number; at: number; push: boolean; jump: boolean }> = [];
      for (const t of teams) {
        const a = appraisals.get(t.teamId);
        if (!a || passed.has(t.teamId)) continue;
        const stillIn = new Set(
          teams.filter((x) => (x.profile ? !passed.has(x.teamId) : opts.human === 'active')).map((x) => x.teamId)
        );
        const d = decide({
          appraisal: a,
          state,
          profile: t.profile!,
          rules,
          teamNames,
          pushes: pushes.get(t.teamId) ?? 0,
          stillIn,
          personLeads: state.leaderTeamId === 'human',
          random: rand,
        });
        if (d.action === 'pass') passed.add(t.teamId);
        else if (d.action === 'bid') {
          const [lo, hi] = t.profile!.thinkMs;
          offers.push({ teamId: t.teamId, amount: d.amount, at: lo + rand() * (hi - lo), push: d.motive === 'push', jump: d.jump });
        }
      }
      if (offers.length === 0) break;
      const first = offers.sort((x, y) => x.at - y.at)[0];
      const minNext = nextMinimumBid(state, rules);
      const team = teams.find((t) => t.teamId === first.teamId)!;
      if (first.amount < minNext - 1e-9 || first.amount > caps.get(first.teamId)! + 1e-9 || first.amount > team.purse) {
        result.refused.push(`${first.teamId} bid ${first.amount} on ${lotPlayer.name} (min ${minNext}, cap ${caps.get(first.teamId)})`);
        passed.add(first.teamId);
        continue;
      }
      result.bids++;
      if (first.push) {
        result.pushes++;
        pushes.set(first.teamId, (pushes.get(first.teamId) ?? 0) + 1);
      }
      if (first.jump) result.jumps++;
      state.currentPrice = first.amount;
      state.leaderTeamId = first.teamId;
      state.hasBids = true;
    }

    opts.onLot?.(
      `${lotPlayer.name} ${lotPlayer.primaryPosition}/${lotPlayer.secondaryPosition ?? '-'} r${lotPlayer.rating} base ${basePrice} -> ${
        state.leaderTeamId ? `${state.leaderTeamId} $${state.currentPrice}` : 'unsold'
      } | ${Array.from(appraisals.values())
        .map((a) => `${a.teamId}:${a.ceiling}${a.motive[0]}${caps.get(a.teamId)}[${(ctx.missing.get(a.teamId) ?? []).join(',')}]`)
        .join(' ')}`
    );
    if (state.leaderTeamId) {
      const winner = teams.find((t) => t.teamId === state.leaderTeamId)!;
      winner.purse = round2(winner.purse - state.currentPrice);
      winner.squad.push(lotPlayer);
      bought.add(playerId);
      return true;
    }
    wentUnsold.add(playerId);
    lotCount.set(playerId, (lotCount.get(playerId) ?? 0) + 1);
    return false;
  }

  const nobodyCanBuy = () => teams.every((t) => t.squad.length >= limit || t.purse < UNSOLD_RETURN_PRICE - 1e-9);

  for (const p of order) {
    if (nobodyCanBuy()) break;
    runLot(p.id, p.basePrice);
  }
  // Re-offer rounds at the re-offer price until a whole round sells nothing.
  for (let round = 0; round < 20; round++) {
    const leftovers = order.filter((p) => !bought.has(p.id));
    if (leftovers.length === 0 || nobodyCanBuy()) break;
    let sold = 0;
    for (const p of leftovers) {
      if (nobodyCanBuy()) break;
      if (runLot(p.id, UNSOLD_RETURN_PRICE)) sold++;
    }
    if (sold === 0) break;
  }

  result.teams = teams.map((t) => {
    const s = squadStrength(t.squad);
    const spent = round2(t.initialPurse - t.purse);
    return {
      teamId: t.teamId,
      personality: t.profile && t.teamId !== 'human' ? t.profile.personality : null,
      spent,
      spentShare: spent / t.initialPurse,
      players: t.squad.length,
      canFieldEleven: s.canFieldEleven,
      score: s.score,
      squadDesc: `${describeSquad(t.squad)} | left $${t.purse.toFixed(1)}M`,
    };
  });
  return result;
}

/** Positions of a squad, for readable failure messages. */
export function describeSquad(squad: AiPlayer[]): string {
  return squad.map((p) => p.primaryPosition as PlayerPosition).join(' ');
}
