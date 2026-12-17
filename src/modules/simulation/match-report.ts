import { Rng } from './rng';
import type { ReplaySide, ReplayTeamStats } from './replay-types';

/** The written match report: a headline, the story of the goals, the man of the match. */

export interface MatchReportInput {
  home: { name: string; score: number };
  away: { name: string; score: number };
  pens: [number, number] | null;
  stats: { home: ReplayTeamStats; away: ReplayTeamStats };
  scorers: Array<{ side: ReplaySide; name: string; minute: string; penalty: boolean }>;
  mvp: { name: string; team: string; matchRating: number; reason: string };
  reds: Array<{ name: string; team: string }>;
  extraTime: boolean;
}

const fill = (template: string, vars: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));

const HEADLINE_WIN_BIG = [
  '{w} Run Riot in {ws}-{ls} Rout of {l}',
  '{w} Thrash {l} {ws}-{ls}',
  'Statement Win: {w} Put {ws} Past {l}',
  '{l} Swept Aside as {w} Hit {ws}',
];
const HEADLINE_WIN = [
  '{w} Beat {l} {ws}-{ls}',
  '{w} See Off {l} in {ws}-{ls} Win',
  '{w} Edge {l} {ws}-{ls}',
  '{w} Take the Spoils Against {l}',
  '{w} Get the Job Done Against {l}',
  '{w} Hold Off {l} for {ws}-{ls} Victory',
];
const HEADLINE_DRAW = [
  '{h} and {a} Share the Points at {hs}-{as}',
  'Honours Even Between {h} and {a}',
  'Nothing to Separate {h} and {a}',
  '{h} and {a} Settle for a {hs}-{as} Draw',
];
const HEADLINE_GOALLESS = [
  'Stalemate: {h} and {a} Draw a Blank',
  'No Way Through for {h} or {a}',
  'Goalless Between {h} and {a}',
];
const HEADLINE_PENS = [
  '{w} Win Shootout {wp}-{lp} After {hs}-{as} Draw',
  'Penalty Glory for {w} Against {l}',
  '{w} Hold Their Nerve From the Spot',
];

const OPENING_DOMINANT = [
  '{t} had the better of the play, with {poss}% of the ball and {shots} shots to {oshots}.',
  'With {poss}% possession and {shots} attempts, {t} set the tempo for most of the match.',
  '{t} controlled the game, out-shooting their opponents {shots} to {oshots}.',
];
const OPENING_CONTRAST = [
  '{t} had {poss}% of the ball, but {o} carved out more chances: {oshots} shots to {shots}.',
  'Possession went the way of {t} ({poss}%), yet {o} were the more dangerous side with {oshots} shots to {shots}.',
  'Plenty of the ball for {t} ({poss}%), but {o} had the sharper attack, {oshots} shots to {shots}.',
];
const OPENING_EVEN = [
  'It was a closely fought contest: possession finished {hp}-{ap} and the shots {hsh}-{ash}.',
  'Neither side could take control for long, with possession split {hp}-{ap}.',
  'An even match on the ball ({hp}% to {ap}%) produced {total} shots between the teams.',
];
const MVP_LINES = [
  '{name} was named Player of the Match ({rating}) for {reason}.',
  'Player of the Match went to {name} of {team}: {reason}, rated {rating}.',
  '{name} ({team}) took the Player of the Match award with {reason}.',
  'The standout performer was {name}, whose {reason} earned a {rating} rating.',
];

export function buildMatchReport(rng: Rng, m: MatchReportInput): string {
  const hs = m.home.score;
  const as = m.away.score;
  const homeWon = hs > as || (hs === as && m.pens !== null && m.pens[0] > m.pens[1]);
  const awayWon = as > hs || (hs === as && m.pens !== null && m.pens[1] > m.pens[0]);
  const w = homeWon ? m.home : m.away;
  const l = homeWon ? m.away : m.home;
  const vars = {
    h: m.home.name,
    a: m.away.name,
    hs,
    as,
    w: w.name,
    l: l.name,
    ws: w.score,
    ls: l.score,
    wp: m.pens ? Math.max(...m.pens) : 0,
    lp: m.pens ? Math.min(...m.pens) : 0,
  };

  let headline: string;
  if (m.pens) headline = fill(rng.pick(HEADLINE_PENS), vars);
  else if (homeWon || awayWon) headline = fill(rng.pick(Math.abs(hs - as) >= 3 ? HEADLINE_WIN_BIG : HEADLINE_WIN), vars);
  else headline = fill(rng.pick(hs === 0 ? HEADLINE_GOALLESS : HEADLINE_DRAW), vars);

  const hp = m.stats.home.possession;
  const ap = m.stats.away.possession;
  // More of the ball is control only with more shots too; more ball but fewer shots is a contrast.
  const onBall: ReplaySide | null = Math.abs(hp - ap) >= 12 ? (hp > ap ? 'home' : 'away') : null;
  const offBall: ReplaySide = onBall === 'home' ? 'away' : 'home';
  const shotGap = onBall ? m.stats[onBall].shots - m.stats[offBall].shots : 0;
  const ballVars = onBall && {
    t: onBall === 'home' ? m.home.name : m.away.name,
    o: onBall === 'home' ? m.away.name : m.home.name,
    poss: onBall === 'home' ? hp : ap,
    shots: m.stats[onBall].shots,
    oshots: m.stats[offBall].shots,
  };
  const opening = ballVars && shotGap !== 0
    ? fill(rng.pick(shotGap > 0 ? OPENING_DOMINANT : OPENING_CONTRAST), ballVars)
    : fill(rng.pick(OPENING_EVEN), { hp, ap, hsh: m.stats.home.shots, ash: m.stats.away.shots, total: m.stats.home.shots + m.stats.away.shots });

  const goalsLine = (side: ReplaySide, team: string) => {
    const goals = m.scorers.filter((s) => s.side === side);
    if (goals.length === 0) return null;
    const byName = new Map<string, string[]>();
    for (const g of goals) byName.set(g.name, [...(byName.get(g.name) ?? []), `${g.minute}'${g.penalty ? ' pen' : ''}`]);
    const list = Array.from(byName, ([name, mins]) => `${name} (${mins.join(', ')})`).join(', ');
    return `${team}: ${list}.`;
  };
  const goals = [goalsLine('home', m.home.name), goalsLine('away', m.away.name)].filter(Boolean).join(' ');
  const goalsPara = goals ? `Goals: ${goals}` : 'Neither goalkeeper was beaten.';

  const extra: string[] = [];
  if (m.extraTime) extra.push(m.pens ? `It went to extra time and then penalties, which ${w.name} won ${vars.wp}-${vars.lp}.` : 'The match needed extra time to find a winner.');
  for (const r of m.reds) extra.push(`${r.name} was sent off for ${r.team}.`);

  const mvp = fill(rng.pick(MVP_LINES), { name: m.mvp.name, team: m.mvp.team, rating: m.mvp.matchRating.toFixed(1), reason: m.mvp.reason });

  return [`${headline}.`, [opening, ...extra].join(' '), goalsPara, mvp].join('\n\n');
}
