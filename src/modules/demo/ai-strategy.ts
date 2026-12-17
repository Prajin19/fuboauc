import { AuctionMode, PlayerPosition } from '@prisma/client';
import { getDynamicBidIncrement } from '../auction/bidding.service';
import {
  canPlayPosition,
  cheapestCompletion,
  PricedPlayer,
  positionName,
  squadCompletion,
} from '../squad/squad-positions';
import { PersonalityProfile } from './ai-personalities';
import { bestEleven, RatedPlayer } from './squad-strength';

/**
 * The AI managers' judgement in a practice auction. Pure functions: the demo driver feeds them
 * what the engine knows (squads, money, the players still to come, the engine's own spending cap
 * and position rules) and places the bids they choose through placeBid, so every bidding rule
 * still applies.
 *
 * Once per player on the block each AI team appraises him (appraise): what he is worth to it
 * given its money, its squad gaps, how scarce his position is and its personality. Then, every
 * time the price moves, it decides (decide): raise (by the minimum or with a jump), bid a rival
 * up, keep quiet while leading, or drop out.
 */

export interface AiPlayer extends RatedPlayer {
  name: string;
  /** His catalog price (what a fair first offer looks like). */
  catalogPrice: number;
}

export interface MarketPlayer extends AiPlayer {
  /** The price he will next be offered at. */
  price: number;
}

export interface TeamState {
  teamId: string;
  name: string;
  purse: number;
  initialPurse: number;
  squad: AiPlayer[];
}

export interface AuctionRules {
  mode: AuctionMode | null;
  /** Legacy rooms' fixed raise. */
  bidIncrement: number;
  minPlayers: number;
  squadSize: number;
  maxPlayers: number;
}

/** Most of its starting budget an AI team ever plans to spend (it keeps at least 5%). */
export const MAX_SPEND = 0.95;

export const round2 = (n: number) => Math.round(n * 100) / 100;
const roundDownHalf = (n: number) => Math.floor(n * 2 + 1e-9) / 2;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Squad places the room lets a team fill. */
export function squadLimit(rules: AuctionRules): number {
  return rules.mode ? rules.maxPlayers : rules.squadSize;
}

/**
 * What is known about the room for one player on the block, shared by every AI team: the
 * players left, and which positions each team still needs for a legal eleven.
 */
export interface LotContext {
  lotPlayer: AiPlayer;
  /** Opening price of this lot. */
  basePrice: number;
  /** Players still to come after him (not bought, not him), at their next price. */
  remaining: MarketPlayer[];
  teams: TeamState[];
  rules: AuctionRules;
  /** Missing positions of each team's closest legal eleven (empty when it can field one). */
  missing: Map<string, PlayerPosition[]>;
  /** Places every team still wants to fill (squad target minus squad). */
  demandSlots: number;
}

export function buildLotContext(
  lotPlayer: AiPlayer,
  basePrice: number,
  remaining: MarketPlayer[],
  teams: TeamState[],
  rules: AuctionRules
): LotContext {
  const market: PricedPlayer[] = [...remaining, { ...lotPlayer, price: basePrice }];
  const missing = new Map<string, PlayerPosition[]>();
  let demandSlots = 0;
  const limit = squadLimit(rules);
  for (const t of teams) {
    const c = squadCompletion(t.squad, market);
    missing.set(t.teamId, c.formationsReady > 0 ? [] : (c.best ?? c.closest).missing);
    if (t.squad.length < limit) demandSlots += Math.max(0, rules.squadSize - t.squad.length);
  }
  return { lotPlayer, basePrice, remaining, teams, rules, missing, demandSlots };
}

export type Motive = 'need' | 'star' | 'upgrade' | 'depth' | 'spend' | 'push';

export interface Appraisal {
  teamId: string;
  /** Highest bid it makes to win him for itself (0: it will not buy him). */
  ceiling: number;
  /** Highest bid it makes only to raise a rival's price (never above what it would accept paying). */
  pushCap: number;
  /**
   * Most it could pay for him without risking its eleven (and, unless he fills a gap, its last 5%):
   * how far it can be pushed by the person (see decide's personLeads).
   */
  fightCap: number;
  motive: Motive;
  /** Why it wants him, or why not. */
  reason: string;
  /** 0-1: how far behind its spending plan it is (it then bids closer to its limit at once). */
  spendDrive: number;
  /** Rivals for whom he fills a missing position, with how few alternatives are left (0-1). */
  rivalUrgency: Record<string, { urgency: number; position: PlayerPosition }>;
}

export interface AppraisalInput {
  ctx: LotContext;
  teamId: string;
  profile: PersonalityProfile;
  /** The engine's maximum affordable bid for this team on this player. */
  maxAffordableBid: number;
  /** False when the squad-position rules refuse this team the player. */
  allowed: boolean;
  /** Mood on the day: a number in [0, 1) that nudges the valuation by up to 6% either way. */
  mood: number;
}

const article = (word: string) => (/^[aeiou]/.test(word) ? 'an' : 'a');

/**
 * The missing position he fills for which the fewest players are left (a right-back who can also
 * play left-back is judged by the scarcer of the two), with how many others could fill it.
 */
export function scarcestNeed(
  player: AiPlayer,
  missing: PlayerPosition[],
  remaining: AiPlayer[]
): { position: PlayerPosition; alternatives: number } | null {
  let best: { position: PlayerPosition; alternatives: number } | null = null;
  for (const position of Array.from(new Set(missing))) {
    if (!canPlayPosition(player, position)) continue;
    const alternatives = remaining.filter((x) => canPlayPosition(x, position)).length;
    if (!best || alternatives < best.alternatives) best = { position, alternatives };
  }
  return best;
}

/**
 * 0-1: how hard it is to find a player for this position: the teams still missing it against
 * the players left who could fill it (those for whom it is only a second position count half,
 * as they are often bought for their first one).
 */
export function positionScarcity(position: PlayerPosition, ctx: LotContext, limit: number): number {
  const likely = ctx.remaining.reduce(
    (s, x) => s + (x.primaryPosition === position ? 1 : canPlayPosition(x, position) ? 0.5 : 0),
    0
  );
  const needing = ctx.teams.filter(
    (t) => t.squad.length < limit && (ctx.missing.get(t.teamId) ?? []).includes(position)
  ).length;
  return clamp(needing / (likely + 1), 0, 1);
}

/** Overall ratings run 90-110: worth grows by 1 every WORTH_STEP points above WORTH_FLOOR. */
export const WORTH_FLOOR = 88;
export const WORTH_STEP = 8;
/** A player rated this high (the top price tier) is a star signing. */
export const STAR_RATING = 108;

/** How valuable a player of this rating is, before squad needs (steeper with starPower). */
export function playerWorth(rating: number, starPower: number): number {
  return Math.pow(Math.max(1, rating - WORTH_FLOOR) / WORTH_STEP, starPower);
}

export function appraise(input: AppraisalInput): Appraisal {
  const { ctx, teamId, profile } = input;
  const p = ctx.lotPlayer;
  const me = ctx.teams.find((t) => t.teamId === teamId)!;
  const rivals = ctx.teams.filter((t) => t.teamId !== teamId);
  const limit = squadLimit(ctx.rules);
  const count = me.squad.length;
  const init = me.initialPurse;

  // Rivals for whom he would fill a gap in the eleven, and how few others could.
  const rivalUrgency: Appraisal['rivalUrgency'] = {};
  for (const r of rivals) {
    if (r.squad.length >= limit) continue;
    const need = scarcestNeed(p, ctx.missing.get(r.teamId) ?? [], ctx.remaining);
    if (!need) continue;
    rivalUrgency[r.teamId] = { urgency: positionScarcity(need.position, ctx, limit), position: need.position };
  }
  const no = (reason: string): Appraisal => ({
    teamId,
    ceiling: 0,
    pushCap: 0,
    fightCap: 0,
    motive: 'depth',
    reason,
    spendDrive: 0,
    rivalUrgency,
  });

  if (count >= limit) return no('its squad is full');
  if (!input.allowed) return no('the squad rules keep its last places for other positions');
  const cap = Math.min(input.maxAffordableBid, me.purse);
  if (cap < ctx.basePrice) return no('it must keep that money to complete its eleven');

  // Money it means to spend from here on, spread over the places it still wants to fill. With
  // its planned squad complete and money still unspent, it adds a player at a time.
  const plan = Math.max(0, me.purse - init * (1 - profile.spendTarget));
  let target = clamp(profile.squadTarget, ctx.rules.minPlayers, limit);
  if (count >= target && plan > 0.02 * init) target = Math.min(limit, count + 1);
  const slotsLeft = Math.max(1, target - count);
  const perSlot = plan / slotsLeft;

  // Behind its spending plan for the places it has filled (or running out of players to buy):
  // it bids closer to its limit at once instead of creeping up.
  const spentShare = (init - me.purse) / init;
  const expectedShare = profile.spendTarget * Math.min(1, count / profile.squadTarget);
  const runningOut = ctx.remaining.length <= Math.max(slotsLeft, 1) * 2 ? 0.5 : 0;
  const spendDrive = clamp((expectedShare - spentShare) / 0.15 + runningOut, 0, 1);

  // Quality relative to the players the teams will actually share out (the best `demand` left).
  const market: AiPlayer[] = [...ctx.remaining, p];
  const demand = Math.max(1, Math.min(market.length, ctx.demandSlots - Math.max(0, ctx.rules.squadSize - count) + slotsLeft));
  const top = [...market].sort((a, b) => b.rating - a.rating).slice(0, demand);
  const avgWorth = top.reduce((s, x) => s + playerWorth(x.rating, profile.starPower), 0) / top.length;
  let value = (perSlot * playerWorth(p.rating, profile.starPower)) / avgWorth;

  // Money to keep for the rest of its eleven after buying him: at realistic prices (others will
  // want those players too, so a cheap re-offer price is not counted on), with a margin; but
  // never more than an even share of its money for each gap still to fill (short of money, it
  // makes do with cheaper players), and never less than they cost at their next price.
  const realistic = ctx.remaining.map((m) => ({ ...m, price: Math.max(m.price, 0.6 * m.catalogPrice) }));
  const after = cheapestCompletion([...me.squad, p], realistic);
  const atNextPrice = cheapestCompletion([...me.squad, p], ctx.remaining)?.cost ?? 0;
  const reserveFor = (margin: number) =>
    after
      ? Math.max(atNextPrice, Math.min(after.cost * margin, (me.purse * after.additions) / (after.additions + 1)))
      : 0;

  // His role in this squad: a missing position, a starter, or cover.
  const myMissing = ctx.missing.get(teamId) ?? [];
  const needPos = scarcestNeed(p, myMissing, ctx.remaining)?.position;
  let motive: Motive;
  let reason: string;
  let role: number;
  /** For a missing position: what it will pay regardless of its spending plan (0 otherwise). */
  let needFloor = 0;
  /** Nobody after him can fill the gap he fills. */
  let lastChance = false;
  /** A clear upgrade going cheap: worth having even with its spending plan done. */
  let bargain = 0;
  // The 5% it means to keep gives way to its eleven: none for the last player who can fill a
  // gap, and at most half of what its other gaps leave over for any other gap.
  const needKeep = () =>
    lastChance ? 0 : Math.min(init * (1 - MAX_SPEND), Math.max(0, me.purse - reserveFor(1.1)) / 2);
  if (needPos) {
    const alternatives = ctx.remaining.filter((x) => canPlayPosition(x, needPos)).length;
    const scarcity = positionScarcity(needPos, ctx, limit);
    role = 1 + profile.needWeight * (0.5 + 0.5 * scarcity);
    motive = 'need';
    reason = scarcity >= 0.5
      ? `one of the last ${positionName(needPos)}s it needs`
      : `needs ${article(positionName(needPos))} ${positionName(needPos)}`;
    // A gap is judged on the role, not on star quality: every personality pays a fair price
    // for it, more the scarcer the position.
    const neutralAvg = top.reduce((s, x) => s + playerWorth(x.rating, 1), 0) / top.length;
    const roleValue = ((perSlot * playerWorth(p.rating, 1)) / neutralAvg) * (1 + Math.max(profile.needWeight, 0.8) * scarcity);
    value = Math.max(value, roleValue / role); // `role` is applied below
    // A legal eleven comes first: the money not needed for its other gaps, shared over the
    // positions it is missing, and all of it for the last player who can fill a gap.
    lastChance = alternatives === 0;
    const free = Math.max(0, me.purse - reserveFor(1.1) - needKeep());
    needFloor = lastChance ? free : (free / Math.max(1, myMissing.length)) * (0.4 + 0.6 * scarcity);
  } else {
    const gain = bestEleven([...me.squad, p]).totalRating - bestEleven(me.squad).totalRating;
    if (gain >= 1) {
      role = 1 + 0.5 * Math.min(1, gain / 12);
      motive = p.rating >= STAR_RATING ? 'star' : 'upgrade';
      reason = 'an upgrade on its starting eleven';
      // Re-offered at under half his catalog price: up to half that price, from the money it
      // means to spend at most (the 5% it keeps back still stays).
      if (ctx.basePrice <= 0.5 * p.catalogPrice) bargain = 0.5 * p.catalogPrice;
    } else {
      role = profile.depthWeight;
      motive = 'depth';
      reason = 'depth for its squad';
    }
  }
  if (count >= profile.squadTarget && !needPos) {
    motive = 'spend';
    reason = 'money left to strengthen the squad';
  }

  // Few players left for the places every team wants: prices have to rise.
  const ratio = market.length / Math.max(1, ctx.demandSlots);
  const pressure = ratio < 1.15 ? 1 + Math.min(0.3, (1.15 - ratio) * 0.8) : ratio > 1.6 ? 0.94 : 1;
  const temper = 1 + profile.aggression * 0.1;
  const mood = 0.94 + input.mood * 0.12;
  value = Math.max(value * role * pressure * temper * mood, bargain);

  // Keep money for the rest of its eleven at a realistic price, and never plan to finish with
  // less than 5% of its budget, except to fill a gap in the eleven (a legal eleven comes first).
  const spendable = me.purse - init * (1 - MAX_SPEND) - reserveFor(1.25);
  const needLimit = me.purse - reserveFor(1.1) - needKeep();
  const moneyLimit = needPos ? Math.min(cap, Math.max(needLimit, lastChance ? ctx.basePrice : 0)) : Math.min(cap, spendable);
  const ceiling = round2(Math.max(0, needPos ? Math.min(Math.max(value, needFloor), moneyLimit) : Math.min(value, moneyLimit)));
  const fightCap = ceiling > 0 ? round2(Math.max(ceiling, moneyLimit)) : 0;

  // Bidding a rival up only to a price it would not mind paying if left holding him.
  const fairPerSlot = ctx.teams.reduce((s, t) => s + Math.max(0, t.purse - t.initialPurse * 0.1), 0) / Math.max(1, ctx.demandSlots);
  const fair = (fairPerSlot * playerWorth(p.rating, 1.25)) / (top.reduce((s, x) => s + playerWorth(x.rating, 1.25), 0) / top.length);
  const pushCap = round2(Math.max(0, Math.min(cap, spendable, Math.max(ceiling, fair) * (0.85 + 0.15 * profile.aggression))));

  return { teamId, ceiling, pushCap, fightCap, motive, reason, spendDrive, rivalUrgency };
}

export interface BidState {
  basePrice: number;
  currentPrice: number;
  leaderTeamId: string | null;
  hasBids: boolean;
}

/** The lowest bid placeBid accepts next (same arithmetic as placeBid). */
export function nextMinimumBid(state: BidState, rules: AuctionRules): number {
  if (!state.hasBids) return state.basePrice;
  return round2(state.currentPrice + getDynamicBidIncrement(state.currentPrice, rules.mode, rules.bidIncrement));
}

export type Decision =
  | { action: 'lead' }
  | { action: 'bid'; amount: number; motive: Motive; reason: string; jump: boolean }
  | { action: 'pass'; reason: string }
  /** It will not buy him but stays in, ready to raise a rival who needs him if that rival leads. */
  | { action: 'watch' };

/** Tactical raises one team makes on one player at most. */
export const MAX_PUSHES_PER_LOT = 2;
/**
 * Outbid by the person on a player it wants, an AI team does not fold at its usual limit: it goes
 * on by the minimum raise up to this share above it (more the more aggressive it is), within what
 * it can pay without risking its eleven (fightCap).
 */
export const FIGHT_BACK_BASE = 0.06;
export const FIGHT_BACK_AGGRESSION = 0.19;

/** Highest bid it makes against the person holding the highest bid. */
export function fightCeiling(a: Appraisal, profile: PersonalityProfile): number {
  if (a.ceiling <= 0) return 0;
  return round2(Math.min(a.fightCap, a.ceiling * (1 + FIGHT_BACK_BASE + FIGHT_BACK_AGGRESSION * profile.aggression)));
}
/** A rival "needs" a player when his position is at least this scarce (positionScarcity). */
export const PUSH_URGENCY = 0.3;
/**
 * ...but not when his position is nearly gone (a team left holding him could cost a team its
 * eleven): tactics never decide who can field a team.
 */
export const PUSH_MAX_URGENCY = 0.7;

export interface DecideInput {
  appraisal: Appraisal;
  state: BidState;
  profile: PersonalityProfile;
  rules: AuctionRules;
  teamNames: Record<string, string>;
  /** Tactical raises it already made on this player. */
  pushes: number;
  /** Teams still in the bidding for him (not passed), any team. */
  stillIn: ReadonlySet<string>;
  /** The highest bid is the person's (not another AI team's). */
  personLeads?: boolean;
  random: () => number;
}

export function decide(input: DecideInput): Decision {
  const { appraisal: a, state, profile, rules } = input;
  if (state.leaderTeamId === a.teamId) return { action: 'lead' };
  const minNext = nextMinimumBid(state, rules);

  if (minNext <= a.ceiling) {
    const increment = getDynamicBidIncrement(minNext, rules.mode, rules.bidIncrement);
    const gap = a.ceiling - minNext;
    let amount = minNext;
    let jump = false;
    // Behind its spending plan it jumps more often and further.
    const jumpChance = profile.jumpChance + (1 - profile.jumpChance) * a.spendDrive;
    const jumpFraction = profile.jumpFraction + (0.9 - profile.jumpFraction) * a.spendDrive;
    if (gap > 3 * increment && input.random() < jumpChance) {
      amount = Math.min(a.ceiling, minNext + roundDownHalf(gap * jumpFraction * (0.6 + 0.4 * input.random())));
      jump = amount > minNext;
    }
    return { action: 'bid', amount: round2(amount), motive: a.motive, reason: a.reason, jump };
  }

  // Outbid by the person on a player it wants: it fights on, a minimum raise at a time.
  if (input.personLeads && state.leaderTeamId && minNext <= fightCeiling(a, profile)) {
    const name = input.teamNames[state.leaderTeamId] ?? 'you';
    return { action: 'bid', amount: minNext, motive: a.motive, reason: `not letting ${name} have him`, jump: false };
  }

  // Too rich for its own plans: it may still raise a rival who needs him, if it can afford to
  // be left holding him at that price.
  const canPush = input.pushes < MAX_PUSHES_PER_LOT && minNext <= a.pushCap;
  const leader = state.leaderTeamId;
  const rival = leader ? a.rivalUrgency[leader] : undefined;
  const urgent = (id: string) => {
    const u = a.rivalUrgency[id]?.urgency ?? 0;
    return u >= PUSH_URGENCY && u <= PUSH_MAX_URGENCY;
  };
  if (canPush && leader && rival && urgent(leader) && input.random() < profile.rivalry) {
    const name = input.teamNames[leader] ?? 'a rival';
    return {
      action: 'bid',
      amount: minNext,
      motive: 'push',
      reason: `making ${name} pay for ${article(positionName(rival.position))} ${positionName(rival.position)} they need`,
      jump: false,
    };
  }

  // A rival who needs him has not bid yet: it waits to see whether it gets the chance.
  const rivalWaiting = Object.keys(a.rivalUrgency).some((id) => id !== leader && urgent(id) && input.stillIn.has(id));
  if (canPush && (!leader || !urgent(leader)) && rivalWaiting) return { action: 'watch' };
  if (a.ceiling <= 0) return { action: 'pass', reason: a.reason };
  return { action: 'pass', reason: 'too expensive for its plans' };
}

/** A small seeded random generator (mulberry32), so simulations and tests repeat exactly. */
export function seededRandom(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
