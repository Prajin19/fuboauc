import { MatchEventType, PlayerPosition } from '@prisma/client';
import { MatchSimulationResult, SimulatedEvent, SimulatedStatistics } from './types';
import { Rng } from './rng';
import * as C from './commentary';
import { Commentator, GoalFinish, GoalLead } from './commentary';
import { buildMatchReport } from './match-report';
import type {
  MatchReplay,
  PlayerMatchStat,
  ReplayEntry,
  ReplayKind,
  ReplayPeriod,
  ReplayPeriodNumber,
  ReplaySide,
  ReplayTeamStats,
} from './replay-types';

export interface SimTeamPlayer {
  id: string;
  name: string;
  /** His strength in the place he plays (his rating at that position). */
  overallRating: number;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  goalkeeperRating: number;
  /** Optional finer attributes (rating-inputs.ts); the engine falls back when absent. */
  heading?: number;
  aggression?: number;
  penalties?: number;
  /** His place on the lineup pitch (x across, y from own goal), for the replay. */
  pitchX?: number;
  pitchY?: number;
  primaryPosition: PlayerPosition;
  assignedPosition: PlayerPosition;
  isGoalkeeper: boolean;
}

export interface SimTeamInput {
  id: string;
  name: string;
  badge?: string | null;
  formation: string;
  averageRating: number;
  goalkeeperRating: number;
  defensiveRating: number;
  midfieldRating: number;
  attackingRating: number;
  players: SimTeamPlayer[];
}

/**
 * Event-based football match simulation. The match is played as a chain of possession phases
 * (about 150 in 90 minutes): who has the ball follows midfield control, how far an attack gets
 * and how good its chance is follow attack against defence, and who shoots, assists, tackles or
 * fouls follows each player's place in the eleven and his attributes. Every shot has a chance
 * quality (xG) that the shooter's finishing and the goalkeeper adjust. Seeded: the same seed
 * and teams give the same match, so a replay is deterministic.
 */

type Line = 'GK' | 'DEF' | 'MID' | 'FWD';
type ShotType = 'big' | 'normal' | 'long' | 'header' | 'freekick';

const LINE_OF: Record<string, Line> = {
  GK: 'GK', CB: 'DEF', LB: 'DEF', RB: 'DEF',
  DMF: 'MID', CMF: 'MID', AMF: 'MID', LMF: 'MID', RMF: 'MID',
  LWF: 'FWD', RWF: 'FWD', SS: 'FWD', CF: 'FWD',
};

type RoleTable = Record<string, number>;
// Who takes each kind of shot, by place in the eleven: forwards most, defenders rarely,
// goalkeepers never in open play.
const SHOT_ROLE: RoleTable = { GK: 0, CB: 0.05, LB: 0.06, RB: 0.06, DMF: 0.12, CMF: 0.26, AMF: 0.55, LMF: 0.36, RMF: 0.36, LWF: 0.72, RWF: 0.72, SS: 0.85, CF: 1 };
const BIG_CHANCE_ROLE: RoleTable = { GK: 0, CB: 0.04, LB: 0.05, RB: 0.05, DMF: 0.06, CMF: 0.18, AMF: 0.45, LMF: 0.3, RMF: 0.3, LWF: 0.7, RWF: 0.7, SS: 0.9, CF: 1 };
const LONG_ROLE: RoleTable = { GK: 0, CB: 0.1, LB: 0.14, RB: 0.14, DMF: 0.45, CMF: 0.8, AMF: 1, LMF: 0.55, RMF: 0.55, LWF: 0.65, RWF: 0.65, SS: 0.75, CF: 0.45 };
const HEADER_ROLE: RoleTable = { GK: 0, CB: 0.7, LB: 0.15, RB: 0.15, DMF: 0.3, CMF: 0.25, AMF: 0.22, LMF: 0.18, RMF: 0.18, LWF: 0.35, RWF: 0.35, SS: 0.55, CF: 1 };
const CREATE_ROLE: RoleTable = { GK: 0.01, CB: 0.08, LB: 0.45, RB: 0.45, DMF: 0.3, CMF: 0.7, AMF: 1, LMF: 0.85, RMF: 0.85, LWF: 0.9, RWF: 0.9, SS: 0.7, CF: 0.45 };
const DEFEND_ROLE: RoleTable = { GK: 0.03, CB: 1, LB: 0.8, RB: 0.8, DMF: 1, CMF: 0.6, AMF: 0.3, LMF: 0.45, RMF: 0.45, LWF: 0.25, RWF: 0.25, SS: 0.2, CF: 0.15 };
const FOUL_ROLE: RoleTable = { GK: 0, CB: 1, LB: 0.8, RB: 0.8, DMF: 1.15, CMF: 0.8, AMF: 0.5, LMF: 0.6, RMF: 0.6, LWF: 0.5, RWF: 0.5, SS: 0.45, CF: 0.55 };
const ON_BALL_ROLE: RoleTable = { GK: 0.1, CB: 0.55, LB: 0.7, RB: 0.7, DMF: 0.85, CMF: 1, AMF: 1, LMF: 0.8, RMF: 0.8, LWF: 0.8, RWF: 0.8, SS: 0.7, CF: 0.6 };
const OFFSIDE_ROLE: RoleTable = { GK: 0, CB: 0.02, LB: 0.04, RB: 0.04, DMF: 0.03, CMF: 0.1, AMF: 0.35, LMF: 0.3, RMF: 0.3, LWF: 0.85, RWF: 0.85, SS: 0.9, CF: 1 };

const SHOT_SHARE: Array<[Exclude<ShotType, 'freekick'>, number]> = [
  ['big', 0.12],
  ['normal', 0.55],
  ['long', 0.23],
  ['header', 0.1],
];
const XG_RANGE: Record<ShotType, [number, number]> = {
  big: [0.28, 0.56],
  normal: [0.066, 0.176],
  long: [0.022, 0.06],
  header: [0.055, 0.15],
  freekick: [0.04, 0.09],
};
const BLOCK_CHANCE: Record<ShotType, number> = { big: 0.07, normal: 0.24, long: 0.3, header: 0.06, freekick: 0.25 };
const ON_TARGET: Record<ShotType, number> = { big: 0.62, normal: 0.46, long: 0.36, header: 0.42, freekick: 0.38 };
const ASSISTED: Record<ShotType, number> = { big: 0.85, normal: 0.7, long: 0.2, header: 0.95, freekick: 0 };

/** An attribute's weight in choosing a player: strongly favours the better ones. */
const q = (attr: number) => Math.pow(Math.max(20, attr) / 75, 2.2);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const avg = (xs: number[]) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const logistic = (x: number) => 1 / (1 + Math.exp(-x));

interface PlayerState {
  p: SimTeamPlayer;
  side: ReplaySide;
  line: Line;
  onPitch: boolean;
  yellow: number;
  red: boolean;
  offAt: number | null;
  goals: number;
  penGoals: number;
  assists: number;
  shots: number;
  onTarget: number;
  keyPasses: number;
  tackles: number;
  saves: number;
  saveValue: number;
  penSaves: number;
  fouls: number;
  penMissed: number;
  involvement: number;
}

interface TeamState {
  side: ReplaySide;
  input: SimTeamInput;
  players: PlayerState[];
  gk: PlayerState;
  control: number;
  attack: number;
  defence: number;
  avgPassing: number;
  score: number;
  shots: number;
  onTarget: number;
  xg: number;
  bigChances: number;
  corners: number;
  fouls: number;
  offsides: number;
  yellow: number;
  red: number;
  saves: number;
  tackles: number;
  possSec: number;
}

const heading = (p: SimTeamPlayer) => p.heading ?? Math.round(p.physical * 0.6 + p.shooting * 0.4);
const aggression = (p: SimTeamPlayer) => p.aggression ?? Math.round(p.defending * 0.5 + p.physical * 0.5);
const penaltySkill = (p: SimTeamPlayer) => p.penalties ?? p.shooting;
const gkSkill = (p: SimTeamPlayer) => (p.goalkeeperRating > 0 ? p.goalkeeperRating : 20);

function makeTeam(input: SimTeamInput, side: ReplaySide): TeamState {
  const players: PlayerState[] = input.players.map((p) => ({
    p,
    side,
    line: p.isGoalkeeper ? 'GK' : LINE_OF[p.assignedPosition] ?? 'MID',
    onPitch: true,
    yellow: 0,
    red: false,
    offAt: null,
    goals: 0,
    penGoals: 0,
    assists: 0,
    shots: 0,
    onTarget: 0,
    keyPasses: 0,
    tackles: 0,
    saves: 0,
    saveValue: 0,
    penSaves: 0,
    fouls: 0,
    penMissed: 0,
    involvement: 0,
  }));
  const gk =
    players.find((s) => s.p.isGoalkeeper) ??
    players.find((s) => s.p.assignedPosition === PlayerPosition.GK) ??
    [...players].sort((a, b) => b.p.goalkeeperRating - a.p.goalkeeperRating)[0];
  gk.line = 'GK';
  for (const s of players) if (s !== gk && s.line === 'GK') s.line = 'DEF';

  const lineAvg = (line: Line) => avg(players.filter((s) => s.line === line).map((s) => s.p.overallRating));
  const overall = input.averageRating || avg(players.map((s) => s.p.overallRating));
  const def = input.defensiveRating || lineAvg('DEF') || overall;
  const mid = input.midfieldRating || lineAvg('MID') || overall;
  const att = input.attackingRating || lineAvg('FWD') || mid;
  const keeper = input.goalkeeperRating || gk.p.overallRating || overall;

  return {
    side,
    input,
    players,
    gk,
    control: 0.55 * mid + 0.25 * overall + 0.2 * def,
    attack: 0.55 * att + 0.35 * mid + 0.1 * overall,
    defence: 0.5 * def + 0.25 * mid + 0.25 * keeper,
    avgPassing: avg(players.filter((s) => s !== gk).map((s) => s.p.passing)) || 60,
    score: 0,
    shots: 0,
    onTarget: 0,
    xg: 0,
    bigChances: 0,
    corners: 0,
    fouls: 0,
    offsides: 0,
    yellow: 0,
    red: 0,
    saves: 0,
    tackles: 0,
    possSec: 0,
  };
}

export function simulateFootballMatch(
  homeInput: SimTeamInput,
  awayInput: SimTeamInput,
  isKnockout = false,
  seed?: string
): MatchSimulationResult {
  const matchSeed = seed ?? `${Date.now()}-${Math.random()}`;
  const rng = new Rng(matchSeed);
  // Commentary draws from its own stream, so wording never changes what happens.
  const voice = new Commentator(new Rng(`${matchSeed}:commentary`));

  const home = makeTeam(homeInput, 'home');
  const away = makeTeam(awayInput, 'away');
  const teams = { home, away };
  const other = (t: TeamState) => (t.side === 'home' ? away : home);
  const all = [...home.players, ...away.players];
  const byId = new Map(all.map((s) => [s.p.id, s]));

  const entries: ReplayEntry[] = [];
  const events: SimulatedEvent[] = [];
  const periods: ReplayPeriod[] = [];

  // Clock of the period being played.
  let period: ReplayPeriodNumber = 1;
  let periodStartMinute = 0;
  let periodRegular = 2700;
  let tlStart = 0;
  let tp = 0;

  const minuteOf = (sec: number) => {
    const raw = Math.floor(sec / 60) + 1 + periodStartMinute;
    const cap = periodStartMinute + periodRegular / 60;
    return raw > cap ? { minute: cap, added: raw - cap } : { minute: raw, added: undefined };
  };
  const minuteLabel = (sec: number) => {
    const m = minuteOf(sec);
    return m.added ? `${m.minute}+${m.added}'` : `${m.minute}'`;
  };
  const matchMinute = () => Math.floor(tp / 60) + periodStartMinute;
  const possession = () => {
    const total = home.possSec + away.possSec;
    return total > 0 ? Math.round((home.possSec / total) * 100) : 50;
  };
  const toAbs = (side: ReplaySide | undefined, ax: number, y: number): [number, number] =>
    side === 'away' ? [round1(100 - ax), round1(100 - y)] : [round1(ax), round1(y)];

  const push = (
    kind: ReplayKind,
    side: ReplaySide | undefined,
    ball: [number, number],
    extra: Partial<ReplayEntry> = {}
  ): ReplayEntry => {
    const { minute, added } = period === 5 ? { minute: 120, added: undefined } : minuteOf(tp);
    const entry: ReplayEntry = {
      t: Math.round(tlStart + tp),
      period,
      minute,
      ...(added ? { added } : {}),
      kind,
      ...(side ? { side } : {}),
      ball,
      score: [home.score, away.score],
      poss: possession(),
      ...extra,
    };
    if (!entry.text) delete entry.text;
    entries.push(entry);
    return entry;
  };
  const dbMinute = () => minuteOf(tp).minute;
  const record = (eventType: MatchEventType, team: TeamState, playerId: string | undefined, description: string, assistPlayerId?: string) =>
    events.push({ minute: dbMinute(), eventType, teamId: team.input.id, playerId: playerId ?? null, assistPlayerId: assistPlayerId ?? null, description });

  const nameVars = (team: TeamState, extra: Record<string, string | number | undefined> = {}) => ({
    team: team.input.name,
    opp: other(team).input.name,
    home: home.input.name,
    away: away.input.name,
    score: `${home.score}-${away.score}`,
    ...extra,
  });

  /** A player of the team on the pitch, weighted; the goalkeeper only when nobody else is. */
  const pickFrom = (
    team: TeamState,
    weight: (s: PlayerState) => number,
    opts: { exclude?: PlayerState[]; allowGk?: boolean } = {}
  ): PlayerState => {
    const pool = team.players.filter((s) => s.onPitch && !opts.exclude?.includes(s) && (opts.allowGk || s !== team.gk));
    if (pool.length === 0) {
      const any = team.players.filter((s) => s.onPitch && !opts.exclude?.includes(s));
      return any.length > 0 ? rng.pick(any) : team.gk;
    }
    return rng.weighted(pool, weight);
  };
  const role = (table: RoleTable, s: PlayerState) => table[s.p.assignedPosition] ?? 0.3;

  /** Team strengths now: a man down costs, and the score late on changes how teams play. */
  const strength = (team: TeamState) => {
    const reds = team.players.filter((s) => s.red).length;
    // Home advantage, then a man down.
    const homeEdge = team.side === 'home' ? 1 : 0;
    let attack = team.attack + 1.5 * homeEdge - 6 * reds;
    let defence = team.defence + homeEdge - 6 * reds;
    const control = team.control - 7 * reds;
    const diff = team.score - other(team).score;
    if (matchMinute() >= 70 && period <= 2) {
      if (diff < 0) {
        attack += 3;
        defence -= 2.5;
      } else if (diff > 0) {
        attack -= 2;
        defence += 2;
      }
    }
    return { attack, defence, control };
  };

  // ---------------------------------------------------------------- moments
  const sendOff = (team: TeamState, s: PlayerState) => {
    s.red = true;
    s.onPitch = false;
    s.offAt = matchMinute();
    team.red += 1;
  };

  const foul = (def: TeamState, att: TeamState, ax: number, opts: { silent?: boolean } = {}): PlayerState => {
    const fouler = pickFrom(def, (s) => role(FOUL_ROLE, s) * q(aggression(s.p)));
    const victim = pickFrom(att, (s) => role(ON_BALL_ROLE, s) * q(s.p.dribbling));
    fouler.fouls += 1;
    def.fouls += 1;
    const y = rng.range(8, 92);
    const ball = toAbs(att.side, ax, y);
    const outfieldLeft = def.players.filter((s) => s.onPitch && s !== def.gk).length;
    const canSendOff = outfieldLeft > 6 && fouler !== def.gk;
    const aggr = aggression(fouler.p);
    const yellowP = 0.135 * Math.pow(aggr / 65, 1.3) * (fouler.yellow > 0 ? 0.22 : 1);
    const vars = nameVars(def, { p: fouler.p.name, o: victim.p.name });

    if (canSendOff && rng.chance(0.0018 * (aggr / 65))) {
      push('FOUL', def.side, ball, { player: fouler.p.id, other: victim.p.id });
      const text = voice.must([C.STRAIGHT_RED, C.SECOND_YELLOW], vars, '{p} is sent off', minuteLabel(tp));
      sendOff(def, fouler);
      push('RED', def.side, ball, { player: fouler.p.id, other: victim.p.id, text });
      record(MatchEventType.RED_CARD, def, fouler.p.id, text);
    } else if (rng.chance(yellowP)) {
      push('FOUL', def.side, ball, { player: fouler.p.id, other: victim.p.id });
      if (fouler.yellow > 0 && canSendOff) {
        def.yellow += 1;
        fouler.yellow += 1;
        const text = voice.must([C.SECOND_YELLOW, C.STRAIGHT_RED], vars, '{p} is sent off for a second booking', minuteLabel(tp));
        record(MatchEventType.YELLOW_CARD, def, fouler.p.id, text);
        sendOff(def, fouler);
        push('RED', def.side, ball, { player: fouler.p.id, other: victim.p.id, text, second: true });
        record(MatchEventType.RED_CARD, def, fouler.p.id, text);
      } else if (fouler.yellow === 0) {
        def.yellow += 1;
        fouler.yellow += 1;
        const text = voice.must([C.YELLOW], vars, '{p} is booked', minuteLabel(tp));
        push('YELLOW', def.side, ball, { player: fouler.p.id, other: victim.p.id, text });
        record(MatchEventType.YELLOW_CARD, def, fouler.p.id, text);
      }
    } else {
      const text = opts.silent || !rng.chance(0.4) ? null : voice.line(C.FOUL, vars);
      push('FOUL', def.side, ball, { player: fouler.p.id, other: victim.p.id, text: text ?? undefined });
    }
    return victim;
  };

  const defensiveAction = (def: TeamState, att: TeamState, comment: boolean) => {
    const defender = pickFrom(def, (s) => role(DEFEND_ROLE, s) * q(s.p.defending));
    const attacker = pickFrom(att, (s) => role(ON_BALL_ROLE, s) * q(s.p.dribbling));
    defender.tackles += 1;
    def.tackles += 1;
    if (!comment) return;
    const kind: ReplayKind = rng.chance(0.55) ? 'TACKLE' : 'INTERCEPTION';
    const text = voice.line(kind === 'TACKLE' ? C.TACKLE : C.INTERCEPTION, nameVars(def, { p: defender.p.name, o: attacker.p.name }));
    if (text) push(kind, def.side, toAbs(att.side, rng.range(30, 80), rng.range(10, 90)), { player: defender.p.id, other: attacker.p.id, text });
  };

  const buildUp = (att: TeamState) => {
    const a = pickFrom(att, (s) => role(ON_BALL_ROLE, s) * q(s.p.passing));
    const b = pickFrom(att, (s) => role(ON_BALL_ROLE, s), { exclude: [a] });
    const text = voice.line(C.BUILD_UP, nameVars(att, { p: a.p.name, o: b.p.name }));
    if (!text) return;
    a.involvement += 1;
    push('BUILD_UP', att.side, toAbs(att.side, rng.range(25, 68), rng.range(8, 92)), { player: a.p.id, other: b.p.id, text });
  };

  const goalLead = (att: TeamState, scorer: PlayerState): GoalLead | null => {
    if (scorer.goals === 3) return 'hatTrick';
    if (scorer.goals === 2 && rng.chance(0.6)) return 'brace';
    const mine = att.score; // after the goal
    const theirs = other(att).score;
    if (matchMinute() >= 85 && mine - theirs >= 0 && mine - theirs <= 1) return 'late';
    if (mine + theirs === 1) return 'opener';
    if (mine === theirs) return 'equaliser';
    if (mine === theirs + 1) return 'goAhead';
    if (mine > theirs) return 'extend';
    return 'consolation';
  };

  /** Resolves one shot. Returns whether a corner follows. */
  const shot = (
    att: TeamState,
    type: ShotType,
    opts: { shooter?: PlayerState; assister?: PlayerState | null; fromCorner?: boolean; ax?: number } = {}
  ): boolean => {
    const def = other(att);
    const s = strength(att);
    const d = strength(def);
    const shooterWeight = (pl: PlayerState) => {
      switch (type) {
        case 'header':
          return role(HEADER_ROLE, pl) * q(heading(pl.p));
        case 'long':
          return role(LONG_ROLE, pl) * q(pl.p.shooting);
        case 'big':
          return role(BIG_CHANCE_ROLE, pl) * q(pl.p.shooting);
        default:
          return role(SHOT_ROLE, pl) * q(pl.p.shooting);
      }
    };
    const shooter = opts.shooter ?? pickFrom(att, shooterWeight, { exclude: opts.assister ? [opts.assister] : [] });
    let assister: PlayerState | null = null;
    if (opts.assister !== undefined) assister = opts.assister;
    else if (rng.chance(ASSISTED[type])) {
      assister = pickFrom(att, (pl) => role(CREATE_ROLE, pl) * q(type === 'header' ? pl.p.passing : avg([pl.p.passing, pl.p.dribbling])), {
        exclude: [shooter],
      });
    }
    // Nobody assists his own shot (the fallback pick can return him when few are left).
    if (assister === shooter) assister = null;

    const [lo, hi] = XG_RANGE[type];
    const baseXg = rng.range(lo, hi);
    const finishing = type === 'header' ? heading(shooter.p) : shooter.p.shooting;
    const keeper = def.gk.onPitch ? gkSkill(def.gk.p) : 20;
    const xg = clamp(
      baseXg * Math.exp(0.025 * (finishing - 75)) * Math.exp(-0.03 * (keeper - 78)) * Math.exp(0.008 * (s.attack - d.defence)),
      0.01,
      0.85
    );
    const pBlock = BLOCK_CHANCE[type];
    const pOn = clamp(ON_TARGET[type] * (0.85 + 0.3 * (finishing / 100)), 0.2, 0.8);
    const pGoalIfOn = clamp(xg / ((1 - pBlock) * pOn), 0.02, 0.93);

    att.shots += 1;
    att.xg += xg;
    shooter.shots += 1;
    if (type === 'big') att.bigChances += 1;
    if (assister) assister.keyPasses += 1;

    const ax = opts.ax ?? (type === 'big' ? rng.range(88, 95) : type === 'long' ? rng.range(68, 78) : type === 'header' ? rng.range(89, 95) : rng.range(80, 90));
    const sy = type === 'big' || type === 'header' ? rng.range(36, 64) : rng.range(22, 78);
    const vars = nameVars(att, { p: shooter.p.name, o: assister?.p.name, gk: def.gk.p.name });

    if (rng.chance(pBlock)) {
      const blocker = pickFrom(def, (pl) => role(DEFEND_ROLE, pl) * q(pl.p.defending));
      blocker.tackles += 1;
      const text = voice.line(C.SHOT_BLOCKED, { ...vars, o: blocker.p.name });
      push('SHOT_BLOCKED', att.side, toAbs(att.side, Math.min(97, ax + 3), sy), { player: shooter.p.id, other: blocker.p.id, xg: Math.round(xg * 100) / 100, text: text ?? undefined });
      return rng.chance(0.4);
    }

    if (rng.chance(pOn)) {
      att.onTarget += 1;
      shooter.onTarget += 1;
      if (rng.chance(pGoalIfOn)) {
        att.score += 1;
        shooter.goals += 1;
        if (assister) {
          assister.assists += 1;
          assister.keyPasses -= 1;
        }
        const lead = goalLead(att, shooter);
        const finishKind: GoalFinish = type === 'freekick' ? 'freekick' : type;
        const leadText = lead ? voice.line(C.GOAL_LEAD[lead], nameVars(att, { p: shooter.p.name })) : null;
        const finishText =
          voice.line(C.GOAL_FINISH[finishKind], vars) ?? voice.line(C.GOAL_FINISH.generic, vars) ?? `${shooter.p.name} scores.`;
        const assistText = assister
          ? voice.line(opts.fromCorner ? C.GOAL_CORNER_ASSIST : C.GOAL_ASSIST, { ...vars, o: assister.p.name })
          : null;
        const text = voice.join(leadText ?? 'GOAL!', finishText, assistText);
        push('GOAL', att.side, toAbs(att.side, 100, rng.range(44, 56)), {
          player: shooter.p.id,
          ...(assister ? { other: assister.p.id } : {}),
          xg: Math.round(xg * 100) / 100,
          onTarget: true,
          text,
        });
        record(MatchEventType.GOAL, att, shooter.p.id, text, assister?.p.id);
        return false;
      }
      def.saves += 1;
      def.gk.saves += 1;
      def.gk.saveValue += 0.08 + 0.9 * xg;
      const big = xg >= 0.2;
      const text = voice.line(big ? C.SAVE_BIG : C.SAVE, vars) ?? voice.line(big ? C.SAVE : C.SAVE_BIG, vars);
      push('SAVE', att.side, toAbs(att.side, 97, rng.range(42, 58)), {
        player: shooter.p.id,
        other: def.gk.p.id,
        xg: Math.round(xg * 100) / 100,
        onTarget: true,
        text: text ?? undefined,
      });
      record(MatchEventType.SAVE, def, def.gk.p.id, text ?? `${def.gk.p.name} saves from ${shooter.p.name}.`);
      return rng.chance(0.22);
    }

    if (xg > 0.08 && rng.chance(0.08)) {
      const text = voice.line(C.WOODWORK, vars);
      push('WOODWORK', att.side, toAbs(att.side, 100, rng.chance(0.5) ? 44.5 : 55.5), { player: shooter.p.id, xg: Math.round(xg * 100) / 100, text: text ?? undefined });
      return false;
    }
    const bank = type === 'big' ? C.SHOT_OFF_BIG : type === 'header' ? C.SHOT_OFF_HEADER : type === 'long' ? C.SHOT_OFF_LONG : C.SHOT_OFF;
    const text = voice.line(bank, vars) ?? voice.line(C.SHOT_OFF, vars);
    const wideY = rng.chance(0.5) ? rng.range(30, 42) : rng.range(58, 70);
    push('SHOT_OFF', att.side, toAbs(att.side, 100, rng.chance(0.35) ? rng.range(45, 55) : wideY), {
      player: shooter.p.id,
      ...(assister ? { other: assister.p.id } : {}),
      xg: Math.round(xg * 100) / 100,
      text: text ?? undefined,
    });
    return false;
  };

  const cornerTaker = (att: TeamState) =>
    pickFrom(att, (s) => (s.line === 'DEF' && s.p.assignedPosition === PlayerPosition.CB ? 0.05 : 1) * q(s.p.passing) * q(s.p.passing));

  const corner = (att: TeamState, depth = 0) => {
    const def = other(att);
    att.corners += 1;
    const taker = cornerTaker(att);
    const cy = rng.chance(0.5) ? 1 : 99;
    const ball = toAbs(att.side, 100, cy);
    const r = rng.next();
    const lateTrailing = matchMinute() >= 88 && att.score < def.score && period <= 2;
    if (r < 0.3 || lateTrailing) {
      const text = voice.line(C.CORNER, nameVars(att, { p: taker.p.name, o: pickFrom(def, () => 1).p.name }));
      push('CORNER', att.side, ball, { player: taker.p.id, text: text ?? undefined });
      tp += rng.range(8, 20);
      // The keeper goes up for a last-minute corner when the team is behind.
      const header = lateTrailing && rng.chance(0.04) ? att.gk : pickFrom(att, (s) => role(HEADER_ROLE, s) * q(heading(s.p)), { exclude: [taker] });
      const again = shot(att, 'header', { shooter: header, assister: taker, fromCorner: true });
      if (again && depth < 1) corner(att, depth + 1);
    } else if (r < 0.36) {
      push('CORNER', att.side, ball, { player: taker.p.id });
      tp += rng.range(10, 25);
      const again = shot(att, 'normal', { assister: taker });
      if (again && depth < 1) corner(att, depth + 1);
    } else {
      const text = rng.chance(0.55) ? voice.line(C.CORNER_CLEARED, nameVars(att, { p: taker.p.name, o: pickFrom(def, (s) => role(HEADER_ROLE, s)).p.name })) : null;
      push('CORNER', att.side, ball, { player: taker.p.id, text: text ?? undefined });
    }
  };

  const freeKickShot = (att: TeamState, ax: number) => {
    const taker = pickFrom(att, (s) => q(s.p.shooting * 0.6 + s.p.passing * 0.4) * (s.line === 'DEF' ? 0.3 : 1));
    const intro = voice.line(C.FREE_KICK_SHOT_INTRO, nameVars(att, { p: taker.p.name }));
    if (intro) push('BUILD_UP', att.side, toAbs(att.side, ax, 50), { player: taker.p.id, text: intro });
    tp += rng.range(20, 45);
    const again = shot(att, 'freekick', { shooter: taker, assister: null, ax });
    if (again) corner(att);
  };

  const penalty = (att: TeamState) => {
    const def = other(att);
    const fouler = pickFrom(def, (s) => role(DEFEND_ROLE, s) * q(aggression(s.p)));
    const victim = pickFrom(att, (s) => role(BIG_CHANCE_ROLE, s) * q(s.p.dribbling));
    const awarded = voice.must([C.PENALTY_AWARDED], nameVars(att, { p: fouler.p.name, o: victim.p.name }), 'Penalty to {team}', minuteLabel(tp));
    def.fouls += 1;
    fouler.fouls += 1;
    push('PENALTY_AWARDED', att.side, toAbs(att.side, 89, 50), { player: fouler.p.id, other: victim.p.id, text: awarded });
    if (fouler.yellow === 0 && rng.chance(0.3)) {
      fouler.yellow += 1;
      def.yellow += 1;
      const text = voice.must([C.YELLOW], nameVars(def, { p: fouler.p.name, o: victim.p.name }), '{p} is booked', minuteLabel(tp));
      push('YELLOW', def.side, toAbs(att.side, 89, 50), { player: fouler.p.id, other: victim.p.id, text });
      record(MatchEventType.YELLOW_CARD, def, fouler.p.id, text);
    }
    tp += rng.range(45, 90);
    const taker = pickFrom(att, (s) => Math.pow(penaltySkill(s.p) / 60, 6));
    const keeper = def.gk.onPitch ? gkSkill(def.gk.p) : 20;
    const pScore = clamp(0.77 + (penaltySkill(taker.p) - 75) * 0.004 - (keeper - 78) * 0.004, 0.6, 0.92);
    const vars = nameVars(att, { p: taker.p.name, gk: def.gk.p.name });
    att.shots += 1;
    att.xg += 0.76;
    att.bigChances += 1;
    taker.shots += 1;
    if (rng.chance(pScore)) {
      att.score += 1;
      att.onTarget += 1;
      taker.onTarget += 1;
      taker.goals += 1;
      taker.penGoals += 1;
      const text = voice.must([C.PENALTY_GOAL], vars, '{p} scores the penalty', minuteLabel(tp));
      push('PENALTY_GOAL', att.side, toAbs(att.side, 100, rng.range(45, 55)), { player: taker.p.id, xg: 0.76, onTarget: true, text });
      record(MatchEventType.PENALTY_GOAL, att, taker.p.id, text);
    } else if (rng.chance(0.7)) {
      att.onTarget += 1;
      taker.onTarget += 1;
      taker.penMissed += 1;
      def.saves += 1;
      def.gk.saves += 1;
      def.gk.penSaves += 1;
      const text = voice.must([C.PENALTY_SAVED], vars, '{gk} saves the penalty', minuteLabel(tp));
      push('PENALTY_MISS', att.side, toAbs(att.side, 97, 50), { player: taker.p.id, other: def.gk.p.id, xg: 0.76, onTarget: true, text });
      record(MatchEventType.PENALTY_MISS, att, taker.p.id, text);
    } else {
      taker.penMissed += 1;
      const text = voice.must([C.PENALTY_MISS], vars, '{p} misses the penalty', minuteLabel(tp));
      push('PENALTY_MISS', att.side, toAbs(att.side, 100, rng.chance(0.5) ? 40 : 60), { player: taker.p.id, xg: 0.76, text });
      record(MatchEventType.PENALTY_MISS, att, taker.p.id, text);
    }
  };

  /** One spell of possession for `att`. */
  const phase = (att: TeamState) => {
    const def = other(att);
    const edge = strength(att).attack - strength(def).defence;

    if (rng.chance(0.105)) {
      const ax = rng.range(18, 86);
      foul(def, att, ax);
      if (ax >= 74 && rng.chance(0.32)) freeKickShot(att, ax);
      return;
    }
    const pProgress = clamp(0.4 * Math.exp(0.015 * edge), 0.2, 0.65);
    if (!rng.chance(pProgress)) {
      const r = rng.next();
      if (r < 0.5) defensiveAction(def, att, rng.chance(0.13));
      else if (r < 0.56) buildUp(att);
      return;
    }
    if (rng.chance(0.08)) buildUp(att);
    if (rng.chance(0.055)) {
      const runner = pickFrom(att, (s) => role(OFFSIDE_ROLE, s));
      const passer = pickFrom(att, (s) => role(CREATE_ROLE, s), { exclude: [runner] });
      att.offsides += 1;
      const text = rng.chance(0.55) ? voice.line(C.OFFSIDE, nameVars(att, { p: runner.p.name, o: passer.p.name })) : null;
      push('OFFSIDE', att.side, toAbs(att.side, rng.range(78, 90), rng.range(15, 85)), { player: runner.p.id, text: text ?? undefined });
      return;
    }
    if (rng.chance(clamp(0.0045 * Math.exp(0.02 * edge), 0.002, 0.012))) {
      penalty(att);
      return;
    }
    const pChance = clamp(0.33 * Math.exp(0.02 * edge), 0.14, 0.55);
    if (rng.chance(pChance)) {
      let r = rng.next();
      let type: ShotType = 'normal';
      for (const [t, share] of SHOT_SHARE) {
        if (r < share) {
          type = t;
          break;
        }
        r -= share;
      }
      if (shot(att, type)) corner(att);
      return;
    }
    const r = rng.next();
    if (r < 0.22) corner(att);
    else if (r < 0.34) {
      const ax = rng.range(68, 88);
      foul(def, att, ax);
      if (ax >= 74 && rng.chance(0.35)) freeKickShot(att, ax);
    } else defensiveAction(def, att, rng.chance(0.12));
  };

  // ---------------------------------------------------------------- periods
  const playPeriod = (n: ReplayPeriodNumber, startMinute: number, regularSec: number, addedMin: number, meanPhase: number, kickOff: ReplaySide) => {
    period = n;
    periodStartMinute = startMinute;
    periodRegular = regularSec;
    tp = 0;
    let end = regularSec + addedMin * 60;
    const startKind: ReplayKind = n === 1 ? 'KICK_OFF' : n === 2 ? 'SECOND_HALF' : n === 3 ? 'EXTRA_TIME' : 'EXTRA_SECOND_HALF';
    const startBank = n === 1 ? C.KICK_OFF : n === 2 ? C.SECOND_HALF : n === 3 ? C.EXTRA_TIME : C.EXTRA_SECOND_HALF;
    push(startKind, kickOff, [50, 50], {
      text: voice.must([startBank], nameVars(teams[kickOff]), 'Play resumes', minuteLabel(0)),
    });
    while (true) {
      const dur = rng.range(meanPhase * 0.45, meanPhase * 1.55);
      if (tp + dur >= end) break;
      // Who has the ball this spell: midfield control, a little home advantage.
      const sh = strength(home);
      const sa = strength(away);
      const pHome = clamp(logistic(0.04 * (sh.control - sa.control) + 0.1), 0.3, 0.7);
      const att = rng.chance(pHome) ? home : away;
      const phaseStart = tp;
      tp += dur * rng.range(0.3, 0.9);
      phase(att);
      tp = Math.max(tp, phaseStart + dur);
      att.possSec += tp - phaseStart;
    }
    // An attack under way when time is up is played out.
    end = Math.round(Math.max(end, tp));
    periods.push({ period: n, startMinute, regularSec, lengthSec: end, tlStart });
    tlStart += end;
  };

  /** A line at the end of a played period (half-time, full-time...). */
  const closeLine = (kind: ReplayKind, text: string, idx: number) => {
    const saved = tlStart;
    const p = periods[idx];
    tlStart = p.tlStart;
    tp = p.lengthSec;
    push(kind, undefined, [50, 50], { text });
    tlStart = saved;
  };

  const halfTimeLine = (bankLevel: readonly string[], bankLead: readonly string[]) => {
    const leader = home.score === away.score ? null : home.score > away.score ? home : away;
    return leader
      ? voice.must([bankLead], nameVars(leader), 'Half-time: {score}', 'HT')
      : voice.must([bankLevel], nameVars(home), 'Half-time: {score}', 'HT');
  };

  const firstKick: ReplaySide = rng.chance(0.5) ? 'home' : 'away';
  const secondKick: ReplaySide = firstKick === 'home' ? 'away' : 'home';
  const level = () => home.score === away.score;
  const winnerLine = (bank: readonly string[], fallback: string, label: string) => {
    const winner = home.score > away.score ? home : away;
    return voice.must([bank], nameVars(winner), fallback, label);
  };

  playPeriod(1, 0, 2700, rng.int(1, 3), 36, firstKick);
  closeLine('HALF_TIME', halfTimeLine(C.HALF_TIME_LEVEL, C.HALF_TIME_LEAD), 0);
  playPeriod(2, 45, 2700, rng.int(2, 5) + (home.red + away.red > 0 ? 1 : 0), 36, secondKick);

  let homePens: number | null = null;
  let awayPens: number | null = null;
  if (isKnockout && level()) {
    closeLine('FULL_TIME', voice.must([C.FULL_TIME_TO_EXTRA], nameVars(home), 'Extra time to come: {score}', 'FT'), 1);
    playPeriod(3, 90, 900, rng.int(0, 2), 42, firstKick);
    closeLine('EXTRA_HALF_TIME', voice.must([C.EXTRA_HALF_TIME], nameVars(home), 'Extra-time half-time: {score}', 'ET HT'), 2);
    playPeriod(4, 105, 900, rng.int(0, 3), 42, secondKick);
    if (level()) {
      closeLine('END_EXTRA_TIME', voice.must([C.END_EXTRA_TIME], nameVars(home), 'Penalties after {score}', 'AET'), 3);
      [homePens, awayPens] = penaltyShootout();
    } else {
      closeLine('END_EXTRA_TIME', winnerLine(C.END_EXTRA_TIME_WIN, '{team} win after extra time', 'AET'), 3);
    }
  } else {
    closeLine(
      'FULL_TIME',
      level() ? voice.must([C.FULL_TIME_DRAW], nameVars(home), 'Full-time: {score}', 'FT') : winnerLine(C.FULL_TIME_WIN, 'Full-time: {score}', 'FT'),
      1
    );
  }

  function penaltyShootout(): [number, number] {
    period = 5;
    periodStartMinute = 120;
    periodRegular = 0;
    tp = 0;
    const kickSec = 60;
    const order = (team: TeamState) =>
      [...team.players.filter((s) => s.onPitch && s !== team.gk)]
        .sort((a, b) => penaltySkill(b.p) - penaltySkill(a.p) || a.p.name.localeCompare(b.p.name))
        .concat(team.gk.onPitch ? [team.gk] : []);
    const takers = { home: order(home), away: order(away) };
    const score: [number, number] = [0, 0];
    const taken = [0, 0];
    const vars0 = nameVars(home);
    push('SHOOTOUT_START', undefined, [89, 50], { text: voice.must([C.SHOOTOUT_START], vars0, 'Penalty shootout', 'PENS'), pens: [0, 0] });
    let decided = false;
    for (let round = 0; !decided && round < 30; round++) {
      for (const side of ['home', 'away'] as const) {
        const i = side === 'home' ? 0 : 1;
        const team = teams[side];
        const def = other(team);
        const list = takers[side];
        const taker = list[round % Math.max(1, list.length)] ?? team.gk;
        const keeper = def.gk.onPitch ? gkSkill(def.gk.p) : 20;
        const pScore = clamp(0.75 + (penaltySkill(taker.p) - 75) * 0.004 - (keeper - 78) * 0.004, 0.55, 0.9);
        tp += kickSec;
        const vars = nameVars(team, { p: taker.p.name, gk: def.gk.p.name });
        taken[i] += 1;
        if (rng.chance(pScore)) {
          score[i] += 1;
          push('SHOOTOUT_GOAL', side, [100, round1(rng.range(44, 56))], {
            player: taker.p.id,
            pens: [score[0], score[1]],
            text: voice.must([C.SHOOTOUT_GOAL], vars, '{p} scores', `pen ${round + 1}`),
          });
        } else if (rng.chance(0.68)) {
          def.gk.penSaves += 1;
          push('SHOOTOUT_MISS', side, [97, 50], {
            player: taker.p.id,
            other: def.gk.p.id,
            pens: [score[0], score[1]],
            text: voice.must([C.SHOOTOUT_SAVED], vars, '{gk} saves from {p}', `pen ${round + 1}`),
          });
        } else {
          push('SHOOTOUT_MISS', side, [100, rng.chance(0.5) ? 38 : 62], {
            player: taker.p.id,
            pens: [score[0], score[1]],
            text: voice.must([C.SHOOTOUT_MISS], vars, '{p} misses', `pen ${round + 1}`),
          });
        }
        // Best of five, then sudden death after each pair.
        if (round < 5) {
          const left = [5 - taken[0], 5 - taken[1]];
          if (score[0] > score[1] + left[1] || score[1] > score[0] + left[0]) decided = true;
        } else if (side === 'away' && score[0] !== score[1]) decided = true;
        if (decided) break;
      }
    }
    if (score[0] === score[1]) score[0] += 1; // never reached: 30 rounds always separate them
    tp += 30;
    const winner = score[0] > score[1] ? home : away;
    push('SHOOTOUT_END', winner.side, [50, 50], {
      pens: [score[0], score[1]],
      text: voice.must([C.SHOOTOUT_END], nameVars(winner, { n: `${Math.max(...score)}-${Math.min(...score)}` }), '{team} win on penalties', 'PENS'),
    });
    periods.push({ period: 5, startMinute: 120, regularSec: 0, lengthSec: Math.round(tp), tlStart });
    tlStart += Math.round(tp);
    return score;
  }

  // ---------------------------------------------------------------- statistics
  const totalPoss = home.possSec + away.possSec || 1;
  const homePossession = clamp(Math.round((home.possSec / totalPoss) * 100), 25, 75);
  const teamStats = (t: TeamState, poss: number): ReplayTeamStats => ({
    possession: poss,
    shots: t.shots,
    onTarget: t.onTarget,
    xg: Math.round(t.xg * 100) / 100,
    bigChances: t.bigChances,
    corners: t.corners,
    fouls: t.fouls,
    offsides: t.offsides,
    yellow: t.yellow,
    red: t.red,
    saves: t.saves,
    passes: Math.round((t.possSec / 60) * rng.range(8.5, 10.5)),
    passAccuracy: clamp(Math.round(74 + (t.avgPassing - 65) * 0.5 + rng.range(-3, 3)), 58, 93),
    tackles: t.tackles,
  });
  const stats = { home: teamStats(home, homePossession), away: teamStats(away, 100 - homePossession) };

  const statistics: SimulatedStatistics = {
    homePossession,
    awayPossession: 100 - homePossession,
    homeShots: home.shots,
    awayShots: away.shots,
    homeShotsOnTarget: home.onTarget,
    awayShotsOnTarget: away.onTarget,
    homeFouls: home.fouls,
    awayFouls: away.fouls,
    homeCorners: home.corners,
    awayCorners: away.corners,
    homeOffsides: home.offsides,
    awayOffsides: away.offsides,
    homeYellowCards: home.yellow,
    awayYellowCards: away.yellow,
    homeRedCards: home.red,
    awayRedCards: away.red,
    homeSaves: home.saves,
    awaySaves: away.saves,
  };

  // ---------------------------------------------------------------- player ratings and MVP
  const regularMinutes = periods.filter((p) => p.period <= 4).reduce((m, p) => m + p.regularSec / 60, 0);
  const winnerSide: ReplaySide | null =
    home.score !== away.score ? (home.score > away.score ? 'home' : 'away') : homePens !== null && awayPens !== null ? (homePens > awayPens ? 'home' : 'away') : null;

  const players: PlayerMatchStat[] = all.map((s) => {
    const team = teams[s.side];
    const conceded = other(team).score;
    let r = 6.0;
    const goalValue = s.line === 'FWD' ? 1.3 : s.line === 'MID' ? 1.4 : 1.5;
    r += (s.goals - s.penGoals) * goalValue + s.penGoals * 1.0;
    r += s.assists * 0.8 + s.keyPasses * 0.12;
    r += (s.onTarget - s.goals) * 0.1 - (s.shots - s.onTarget) * 0.04;
    r += Math.min(0.8, s.tackles * (s.line === 'DEF' || s.line === 'MID' ? 0.08 : 0.05));
    r += Math.min(0.3, s.involvement * 0.04);
    r -= s.fouls * 0.03 + s.penMissed * 0.6;
    if (s.line === 'GK') {
      r += s.saveValue + s.penSaves * 0.7;
      r += conceded === 0 ? 0.45 : -0.3 * conceded;
    } else if (s.line === 'DEF') {
      r += conceded === 0 ? 0.25 : -0.15 * conceded;
    } else if (s.p.assignedPosition === PlayerPosition.DMF && conceded === 0) {
      r += 0.15;
    }
    if (winnerSide) r += winnerSide === s.side ? 0.3 : -0.25;
    if (s.yellow > 0 && !s.red) r -= 0.3;
    if (s.red) r -= 1.4;
    r += rng.range(-0.2, 0.2);
    return {
      id: s.p.id,
      side: s.side,
      matchRating: round1(clamp(r, 3.0, 10.0)),
      goals: s.goals,
      assists: s.assists,
      shots: s.shots,
      onTarget: s.onTarget,
      keyPasses: Math.max(0, s.keyPasses),
      tackles: s.tackles,
      saves: s.saves,
      yellow: s.yellow,
      red: s.red,
      minutes: s.red && s.offAt !== null ? Math.min(regularMinutes, s.offAt) : regularMinutes,
    };
  });

  const ranked = [...players].sort(
    (a, b) =>
      b.matchRating - a.matchRating ||
      Number(b.side === winnerSide) - Number(a.side === winnerSide) ||
      b.goals + b.assists - (a.goals + a.assists) ||
      (byId.get(a.id)!.p.name < byId.get(b.id)!.p.name ? -1 : 1)
  );
  const mvp = ranked[0];
  const mvpState = byId.get(mvp.id)!;
  const reasonParts: string[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (mvp.goals > 0) reasonParts.push(plural(mvp.goals, 'goal', 'goals'));
  if (mvp.assists > 0) reasonParts.push(plural(mvp.assists, 'assist', 'assists'));
  if (mvpState.line === 'GK') {
    if (mvp.saves > 0) reasonParts.push(plural(mvp.saves, 'save', 'saves'));
    if (mvpState.penSaves > 0) reasonParts.push(plural(mvpState.penSaves, 'penalty save', 'penalty saves'));
    if (other(teams[mvp.side]).score === 0) reasonParts.push('a clean sheet');
  }
  if (reasonParts.length === 0 && mvp.tackles > 0) reasonParts.push(plural(mvp.tackles, 'tackle or interception', 'tackles and interceptions'));
  if (reasonParts.length === 0 && mvp.keyPasses > 0) reasonParts.push(plural(mvp.keyPasses, 'chance created', 'chances created'));
  const reason = reasonParts.length > 0 ? reasonParts.join(', ') : 'an all-round display';

  const replay: MatchReplay = {
    version: 1,
    seed: matchSeed,
    home: replayTeam(home),
    away: replayTeam(away),
    periods,
    entries,
    stats,
    players,
    mvp: { playerId: mvp.id, side: mvp.side, matchRating: mvp.matchRating, reason },
    score: [home.score, away.score],
    pens: homePens !== null && awayPens !== null ? [homePens, awayPens] : null,
  };

  const reportText = buildMatchReport(new Rng(`${matchSeed}:report`), {
    home: { name: home.input.name, score: home.score },
    away: { name: away.input.name, score: away.score },
    pens: replay.pens,
    stats,
    scorers: entries
      .filter((e) => e.kind === 'GOAL' || e.kind === 'PENALTY_GOAL')
      .map((e) => ({ side: e.side!, name: byId.get(e.player!)!.p.name, minute: e.added ? `${e.minute}+${e.added}` : `${e.minute}`, penalty: e.kind === 'PENALTY_GOAL' })),
    mvp: { name: mvpState.p.name, team: teams[mvp.side].input.name, matchRating: mvp.matchRating, reason },
    reds: entries.filter((e) => e.kind === 'RED').map((e) => ({ name: byId.get(e.player!)!.p.name, team: teams[e.side!].input.name })),
    extraTime: periods.some((p) => p.period === 3),
  });

  return {
    homeScore: home.score,
    awayScore: away.score,
    homePenaltyScore: homePens,
    awayPenaltyScore: awayPens,
    events,
    statistics,
    reportText,
    mvpPlayerId: mvp.id,
    replay,
  };
}

const DEFAULT_SPOT: Record<string, [number, number]> = {
  GK: [50, 10], CB: [50, 24], LB: [14, 26], RB: [86, 26], DMF: [50, 44], CMF: [50, 56], AMF: [50, 70],
  LMF: [16, 56], RMF: [84, 56], LWF: [18, 78], RWF: [82, 78], SS: [42, 82], CF: [50, 88],
};

function replayTeam(team: TeamState) {
  const order = [...team.players].sort((a, b) => {
    const rank = (s: PlayerState) => ['GK', 'DEF', 'MID', 'FWD'].indexOf(s.line);
    return rank(a) - rank(b) || (a.p.pitchX ?? 50) - (b.p.pitchX ?? 50);
  });
  return {
    teamId: team.input.id,
    name: team.input.name,
    formation: team.input.formation,
    players: order.map((s, i) => {
      const [dx, dy] = DEFAULT_SPOT[s.p.assignedPosition] ?? [50, 50];
      return {
        id: s.p.id,
        name: s.p.name,
        position: s.p.assignedPosition,
        x: s.p.pitchX ?? dx,
        y: s.p.pitchY ?? dy,
        number: i + 1,
      };
    }),
  };
}
