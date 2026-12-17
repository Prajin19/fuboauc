import { describe, it, expect } from 'vitest';
import { PlayerPosition } from '@prisma/client';
import { PERSONALITY_PROFILES } from '../src/modules/demo/ai-personalities';
import {
  AiPlayer,
  appraise,
  Appraisal,
  buildLotContext,
  decide,
  FIGHT_BACK_AGGRESSION,
  FIGHT_BACK_BASE,
  fightCeiling,
  MarketPlayer,
  MAX_SPEND,
  nextMinimumBid,
  playerWorth,
  PUSH_MAX_URGENCY,
  PUSH_URGENCY,
  scarcestNeed,
  TeamState,
} from '../src/modules/demo/ai-strategy';
import { rankByStrength, squadStrength } from '../src/modules/demo/squad-strength';
import { catalogPlayers, SIM_RULES } from './setup/ai-auction-sim';

/**
 * The AI managers' decisions in practice auctions (pure: no database). Players come from the real
 * catalog, so prices and ratings are realistic.
 */

const CATALOG: AiPlayer[] = catalogPlayers().map((p) => ({
  id: p.id,
  name: p.name,
  primaryPosition: p.primaryPosition,
  secondaryPosition: p.secondaryPosition,
  rating: p.overallRating,
  catalogPrice: p.basePrice,
}));
const byName = (name: string) => {
  const p = CATALOG.find((x) => x.name === name);
  if (!p) throw new Error(`No catalog player ${name}`);
  return p;
};
const market = (exclude: AiPlayer[]): MarketPlayer[] =>
  CATALOG.filter((p) => !exclude.some((e) => e.id === p.id)).map((p) => ({ ...p, price: p.catalogPrice }));
const team = (teamId: string, purse: number, squad: AiPlayer[] = [], initialPurse = 100): TeamState => ({
  teamId,
  name: teamId.toUpperCase(),
  purse,
  initialPurse,
  squad,
});
/** An eleven of the given positions from the catalog's lowest-rated players (the cheapest). */
function squadOf(positions: PlayerPosition[], avoid: AiPlayer[] = []): AiPlayer[] {
  const used = new Set(avoid.map((a) => a.id));
  return positions.map((pos) => {
    const p = [...CATALOG]
      .filter((x) => x.primaryPosition === pos && !used.has(x.id))
      .sort((a, b) => a.rating - b.rating)[0];
    used.add(p.id);
    return p;
  });
}

function appraisalFor(
  lot: AiPlayer,
  teams: TeamState[],
  opts: {
    teamId?: string;
    personality?: keyof typeof PERSONALITY_PROFILES;
    cap?: number;
    allowed?: boolean;
    remaining?: MarketPlayer[];
    /** The lot's opening price (default: his catalog price). */
    basePrice?: number;
  } = {}
): Appraisal {
  const teamId = opts.teamId ?? teams[0].teamId;
  const remaining = opts.remaining ?? market([lot, ...teams.flatMap((t) => t.squad)]);
  const ctx = buildLotContext(lot, opts.basePrice ?? lot.catalogPrice, remaining, teams, SIM_RULES);
  const me = teams.find((t) => t.teamId === teamId)!;
  return appraise({
    ctx,
    teamId,
    profile: PERSONALITY_PROFILES[opts.personality ?? 'BALANCED_SQUAD'],
    maxAffordableBid: opts.cap ?? me.purse,
    allowed: opts.allowed ?? true,
    mood: 0.5,
  });
}

describe('AI demo: player value', () => {
  it('rises with rating, and more steeply for a star-focused manager', () => {
    expect(playerWorth(90, 1)).toBeGreaterThan(playerWorth(80, 1));
    const star = PERSONALITY_PROFILES.STAR_FOCUSED.starPower;
    const budget = PERSONALITY_PROFILES.BUDGET_CONSCIOUS.starPower;
    expect(playerWorth(94, star) / playerWorth(80, star)).toBeGreaterThan(playerWorth(94, budget) / playerWorth(80, budget));
  });

  it('a star-focused manager pays relatively more for a star than a budget-conscious one', () => {
    const star = byName('Lionel Messi');
    const solid = CATALOG.filter((p) => p.rating >= 100 && p.rating <= 102 && p.primaryPosition === star.primaryPosition)[0]
      ?? CATALOG.filter((p) => p.rating >= 100 && p.rating <= 102)[0];
    const teams = [team('a', 100), team('b', 100), team('c', 100)];
    const ratio = (personality: 'STAR_FOCUSED' | 'BUDGET_CONSCIOUS') =>
      appraisalFor(star, teams, { personality }).ceiling / Math.max(0.5, appraisalFor(solid, teams, { personality }).ceiling);
    expect(ratio('STAR_FOCUSED')).toBeGreaterThan(ratio('BUDGET_CONSCIOUS'));
  });

  it('an aggressive manager values the same player at least as high as a budget-conscious one', () => {
    const p = byName('Kevin De Bruyne');
    const teams = [team('a', 100), team('b', 100)];
    expect(appraisalFor(p, teams, { personality: 'AGGRESSIVE' }).ceiling).toBeGreaterThanOrEqual(
      appraisalFor(p, teams, { personality: 'BUDGET_CONSCIOUS' }).ceiling
    );
  });
});

describe('AI demo: appraisal limits', () => {
  it('will not buy with a full squad, against the position rules, or when the engine caps it below the opening price', () => {
    const p = byName('Kevin De Bruyne');
    const full = squadOf(['GK', 'GK', 'CB', 'CB', 'CB', 'LB', 'RB', 'DMF', 'CMF', 'CMF', 'AMF', 'LWF', 'RWF', 'CF', 'CF', 'CMF', 'CB', 'CF'], [p]);
    expect(full).toHaveLength(SIM_RULES.maxPlayers);
    expect(appraisalFor(p, [team('a', 50, full), team('b', 100)]).ceiling).toBe(0);
    expect(appraisalFor(p, [team('a', 100), team('b', 100)], { allowed: false }).ceiling).toBe(0);
    expect(appraisalFor(p, [team('a', 100), team('b', 100)], { cap: p.catalogPrice - 0.5 }).ceiling).toBe(0);
  });

  it('never goes above the engine cap or its purse', () => {
    for (const p of CATALOG.filter((_, i) => i % 9 === 0)) {
      const a = appraisalFor(p, [team('a', 40), team('b', 100)], { cap: 25, personality: 'AGGRESSIVE' });
      expect(a.ceiling).toBeLessThanOrEqual(25);
      expect(a.pushCap).toBeLessThanOrEqual(25);
      expect(a.fightCap).toBeLessThanOrEqual(25);
      if (a.ceiling > 0) expect(a.fightCap).toBeGreaterThanOrEqual(a.ceiling);
      else expect(a.fightCap).toBe(0);
    }
  });

  it('keeps 5% of its budget back for anything but a gap in its eleven', () => {
    // A squad with a legal eleven: nothing it buys now fills a gap.
    const eleven = squadOf(['GK', 'LB', 'CB', 'CB', 'RB', 'DMF', 'CMF', 'CMF', 'LWF', 'CF', 'RWF']);
    for (const p of CATALOG.filter((x) => !eleven.some((e) => e.id === x.id)).slice(0, 40)) {
      const a = appraisalFor(p, [team('a', 30, eleven), team('b', 100)], { personality: 'AGGRESSIVE' });
      expect(a.motive).not.toBe('need');
      expect(a.ceiling).toBeLessThanOrEqual(30 - 100 * (1 - MAX_SPEND) + 1e-9);
      // Pushed by the person, it still keeps them.
      expect(fightCeiling(a, PERSONALITY_PROFILES.AGGRESSIVE)).toBeLessThanOrEqual(30 - 100 * (1 - MAX_SPEND) + 1e-9);
    }
  });

  it('values a player who fills a missing position above an equal player it does not need', () => {
    // Everything but a goalkeeper: a keeper is a need, an extra striker is not.
    const outfield = squadOf(['LB', 'CB', 'CB', 'RB', 'DMF', 'CMF', 'CMF', 'LWF', 'CF', 'RWF']);
    const keeper = [...CATALOG].filter((p) => p.primaryPosition === 'GK').sort((a, b) => a.rating - b.rating)[3];
    const striker = [...CATALOG]
      .filter((p) => p.primaryPosition === 'CF' && !outfield.some((o) => o.id === p.id))
      .sort((a, b) => Math.abs(a.rating - keeper.rating) - Math.abs(b.rating - keeper.rating))[0];
    const teams = [team('a', 60, outfield), team('b', 100)];
    const forKeeper = appraisalFor(keeper, teams);
    const forStriker = appraisalFor(striker, teams);
    expect(forKeeper.motive).toBe('need');
    expect(forKeeper.reason).toMatch(/goalkeeper/i);
    expect(forKeeper.ceiling).toBeGreaterThan(forStriker.ceiling);
  });

  it('spends what its other gaps leave for the last player who can fill a gap', () => {
    const outfield = squadOf(['LB', 'CB', 'CB', 'RB', 'DMF', 'CMF', 'CMF', 'LWF', 'CF', 'RWF']);
    const keeper = CATALOG.find((p) => p.primaryPosition === 'GK')!;
    // Nobody else can keep goal: he is the last chance for a legal eleven.
    const remaining = market([keeper, ...outfield]).filter((p) => p.primaryPosition !== 'GK');
    const a = appraisalFor(keeper, [team('a', 40, outfield), team('b', 100)], { remaining, personality: 'BUDGET_CONSCIOUS' });
    expect(a.motive).toBe('need');
    expect(a.ceiling).toBeGreaterThan(30);
    expect(a.ceiling).toBeLessThanOrEqual(40);
  });

  it('takes a clear upgrade re-offered cheap even with its spending done, without touching the 5% it keeps', () => {
    const eleven = squadOf(['GK', 'LB', 'CB', 'CB', 'RB', 'DMF', 'CMF', 'CMF', 'LWF', 'CF', 'RWF']);
    const star = byName('Erling Haaland');
    // 93% of $100M spent and a legal eleven: nothing left in its spending plan.
    const teams = [team('a', 7, eleven), team('b', 7)];
    expect(appraisalFor(star, teams, { personality: 'BUDGET_CONSCIOUS' }).ceiling).toBeLessThan(star.catalogPrice);
    const cheap = appraisalFor(star, teams, { personality: 'BUDGET_CONSCIOUS', basePrice: 0.5 });
    expect(cheap.motive).not.toBe('need');
    expect(cheap.ceiling).toBeGreaterThanOrEqual(0.5);
    expect(cheap.ceiling).toBeLessThanOrEqual(7 - 100 * (1 - MAX_SPEND) + 1e-9);
  });

  it('judges a two-position player by the scarcer of the positions he fills', () => {
    const lahm = byName('Philipp Lahm'); // RB / LB
    const remaining = market([lahm]).filter((p) => !(p.primaryPosition === 'RB' || p.secondaryPosition === 'RB'));
    const need = scarcestNeed(lahm, ['LB', 'RB'], remaining);
    expect(need).toEqual({ position: 'RB', alternatives: 0 });
  });
});

describe('AI demo: bidding decisions', () => {
  const profile = PERSONALITY_PROFILES.BALANCED_SQUAD;
  const base: Appraisal = {
    teamId: 'a',
    ceiling: 12,
    pushCap: 0,
    fightCap: 20,
    motive: 'upgrade',
    reason: 'an upgrade',
    spendDrive: 0,
    rivalUrgency: {},
  };
  const run = (a: Appraisal, state: Parameters<typeof decide>[0]['state'], random = () => 0.99, extra: Partial<Parameters<typeof decide>[0]> = {}) =>
    decide({ appraisal: a, state, profile, rules: SIM_RULES, teamNames: { a: 'A', b: 'B', c: 'C' }, pushes: 0, stillIn: new Set(['a', 'b', 'c']), random, ...extra });

  it('uses the engine minimum raise (Rush: 0.5 below $5M, 1 to $15M, 2 above)', () => {
    expect(nextMinimumBid({ basePrice: 4, currentPrice: 4, leaderTeamId: null, hasBids: false }, SIM_RULES)).toBe(4);
    expect(nextMinimumBid({ basePrice: 4, currentPrice: 4.5, leaderTeamId: 'b', hasBids: true }, SIM_RULES)).toBe(5);
    expect(nextMinimumBid({ basePrice: 4, currentPrice: 10, leaderTeamId: 'b', hasBids: true }, SIM_RULES)).toBe(11);
    expect(nextMinimumBid({ basePrice: 4, currentPrice: 16, leaderTeamId: 'b', hasBids: true }, SIM_RULES)).toBe(18);
  });

  it('holds while it leads, raises by the minimum while under its limit, and drops out above it', () => {
    expect(run(base, { basePrice: 5, currentPrice: 8, leaderTeamId: 'a', hasBids: true }).action).toBe('lead');
    expect(run(base, { basePrice: 5, currentPrice: 8, leaderTeamId: 'b', hasBids: true })).toMatchObject({ action: 'bid', amount: 9, jump: false });
    const out = run(base, { basePrice: 5, currentPrice: 12, leaderTeamId: 'b', hasBids: true });
    expect(out.action).toBe('pass');
  });

  it('outbid by the person, it fights on by the minimum raise a little past its limit (more if aggressive)', () => {
    const state = { basePrice: 5, currentPrice: 12, leaderTeamId: 'b', hasBids: true };
    // Another AI team at 12: out, as before.
    expect(run(base, state).action).toBe('pass');
    // The person at 12: one more raise, by the minimum, saying why.
    const fight = run(base, state, () => 0, { personLeads: true });
    expect(fight).toMatchObject({ action: 'bid', amount: 13, jump: false, motive: 'upgrade' });
    if (fight.action === 'bid') expect(fight.reason).toBe('not letting B have him');
    // Not without end: the stretch is a share of its limit.
    const limit = fightCeiling(base, profile);
    expect(limit).toBeCloseTo(12 * (1 + FIGHT_BACK_BASE + FIGHT_BACK_AGGRESSION * profile.aggression), 2);
    expect(run(base, { ...state, currentPrice: 16 }, () => 0, { personLeads: true }).action).toBe('pass');
    // An aggressive manager stretches further than a budget-conscious one.
    expect(fightCeiling(base, PERSONALITY_PROFILES.AGGRESSIVE)).toBeGreaterThan(fightCeiling(base, PERSONALITY_PROFILES.BUDGET_CONSCIOUS));
  });

  it('never fights past what it can pay without risking its eleven, nor for a player it does not want', () => {
    const state = { basePrice: 5, currentPrice: 12, leaderTeamId: 'b', hasBids: true };
    expect(fightCeiling({ ...base, fightCap: 12 }, PERSONALITY_PROFILES.AGGRESSIVE)).toBe(12);
    expect(run({ ...base, fightCap: 12 }, state, () => 0, { personLeads: true }).action).toBe('pass');
    expect(fightCeiling({ ...base, ceiling: 0, fightCap: 0 }, PERSONALITY_PROFILES.AGGRESSIVE)).toBe(0);
    expect(run({ ...base, ceiling: 0, fightCap: 0 }, state, () => 0, { personLeads: true }).action).toBe('pass');
  });

  it('jump bids land between the minimum and its limit', () => {
    for (let i = 0; i < 50; i++) {
      const r = (i + 0.5) / 50;
      const d = run({ ...base, ceiling: 30, spendDrive: 1 }, { basePrice: 5, currentPrice: 6, leaderTeamId: 'b', hasBids: true }, () => r * 0.5);
      expect(d.action).toBe('bid');
      if (d.action === 'bid') {
        expect(d.amount).toBeGreaterThanOrEqual(7);
        expect(d.amount).toBeLessThanOrEqual(30);
        expect(d.jump).toBe(d.amount > 7);
      }
    }
  });

  it('bids a rival up only when that rival needs him and the raise is one it could afford to be left with', () => {
    const pusher: Appraisal = { ...base, ceiling: 5, pushCap: 10, rivalUrgency: { b: { urgency: 0.5, position: 'LB' } } };
    const state = { basePrice: 5, currentPrice: 7, leaderTeamId: 'b', hasBids: true };
    const push = run(pusher, state, () => 0);
    expect(push).toMatchObject({ action: 'bid', amount: 8, motive: 'push' });
    if (push.action === 'bid') expect(push.reason).toMatch(/B pay for a left-back/);
    // Above what it could carry: no.
    expect(run(pusher, { ...state, currentPrice: 10 }, () => 0).action).toBe('pass');
    // A rival who barely needs him, or one about to lose its eleven without him: no.
    expect(run({ ...pusher, rivalUrgency: { b: { urgency: PUSH_URGENCY / 2, position: 'LB' } } }, state, () => 0).action).toBe('pass');
    expect(run({ ...pusher, rivalUrgency: { b: { urgency: PUSH_MAX_URGENCY + 0.1, position: 'LB' } } }, state, () => 0).action).toBe('pass');
    // Not more than twice on one player.
    expect(run(pusher, state, () => 0, { pushes: 2 }).action).toBe('pass');
  });

  it('waits for a rival who needs him to bid before giving up on bidding him up', () => {
    const watcher: Appraisal = { ...base, ceiling: 0, pushCap: 10, rivalUrgency: { c: { urgency: 0.5, position: 'GK' } } };
    expect(run(watcher, { basePrice: 5, currentPrice: 5, leaderTeamId: null, hasBids: false }).action).toBe('watch');
    // That rival is out: nothing to wait for.
    expect(
      run(watcher, { basePrice: 5, currentPrice: 5, leaderTeamId: null, hasBids: false }, () => 0.99, { stillIn: new Set(['a', 'b']) }).action
    ).toBe('pass');
  });
});

describe('AI demo: squad strength and the winner', () => {
  it('counts an empty place in the eleven as nothing', () => {
    const eleven = squadOf(['GK', 'LB', 'CB', 'CB', 'RB', 'DMF', 'CMF', 'CMF', 'LWF', 'CF', 'RWF']);
    const full = squadStrength(eleven);
    const short = squadStrength(eleven.filter((p) => p.primaryPosition !== 'GK'));
    expect(full.canFieldEleven).toBe(true);
    expect(full.eleven.every((s) => s.index >= 0)).toBe(true);
    expect(short.canFieldEleven).toBe(false);
    expect(short.eleven.some((s) => s.index < 0)).toBe(true);
    expect(short.score).toBeLessThan(full.score - 5);
  });

  it('a better eleven scores higher, and a tie goes to the team with more money left', () => {
    const weak = squadOf(['GK', 'LB', 'CB', 'CB', 'RB', 'DMF', 'CMF', 'CMF', 'LWF', 'CF', 'RWF']);
    const strong = weak.map((p) => ({ ...p, rating: p.rating + 5 }));
    expect(squadStrength(strong).score).toBeGreaterThan(squadStrength(weak).score);
    const ranked = rankByStrength([
      { id: 'x', score: 80, purseLeft: 2 },
      { id: 'y', score: 80, purseLeft: 9 },
      { id: 'z', score: 81, purseLeft: 0 },
    ]);
    expect(ranked.map((r) => r.id)).toEqual(['z', 'y', 'x']);
  });
});
