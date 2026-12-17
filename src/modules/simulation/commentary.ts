import { Rng } from './rng';

/**
 * Match commentary: template banks filled with player and team names, and a commentator that
 * never uses a template twice in one match. Placeholders: {p} acting player, {o} second player,
 * {gk} goalkeeper, {team} acting team, {opp} the other team, {home} {away}, {score}, {n}.
 */

export type CommentaryVars = Record<string, string | number | undefined>;

const placeholders = (template: string) => Array.from(template.matchAll(/\{(\w+)\}/g), (m) => m[1]);

const fill = (template: string, vars: CommentaryVars) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));

export class Commentator {
  private usedTemplates = new Set<string>();
  private usedTexts = new Set<string>();

  constructor(private readonly rng: Rng) {}

  /**
   * A line from the bank whose template has not been used in this match, or null. Templates
   * that name someone not in this moment (no assist, say) are skipped.
   */
  line(bank: readonly string[], vars: CommentaryVars): string | null {
    const free = bank.filter((t) => !this.usedTemplates.has(t) && placeholders(t).every((k) => vars[k] !== undefined && vars[k] !== ''));
    while (free.length > 0) {
      const [template] = free.splice(Math.floor(this.rng.next() * free.length), 1);
      const text = fill(template, vars);
      if (this.usedTexts.has(text)) continue;
      this.usedTemplates.add(template);
      this.usedTexts.add(text);
      return text;
    }
    return null;
  }

  /** A line that must be said: the banks in turn, then a plain line made unique by the minute. */
  must(banks: ReadonlyArray<readonly string[]>, vars: CommentaryVars, plain: string, minuteLabel: string): string {
    for (const bank of banks) {
      const text = this.line(bank, vars);
      if (text) return text;
    }
    let text = `${fill(plain, vars)} (${minuteLabel})`;
    while (this.usedTexts.has(text)) text += '.';
    this.usedTexts.add(text);
    return text;
  }

  /** Joins parts picked separately (each already unique) into one line. */
  join(...parts: Array<string | null | undefined>): string {
    let text = parts.filter((p): p is string => Boolean(p)).join(' ');
    while (this.usedTexts.has(text)) text += ' ';
    this.usedTexts.add(text);
    return text;
  }
}

export const KICK_OFF = [
  '{home} get us under way against {away}.',
  'The referee blows the whistle and {home} kick off against {away}.',
  "We're off! {home} and {away} go head to head.",
  'Kick-off: {away} are the visitors, {home} start with the ball.',
  'And we are up and running between {home} and {away}.',
  'The players are out, the crowd is loud, and {home} roll the ball forward to begin.',
  'Ninety minutes to decide it: {home} against {away} is under way.',
  'Here we go. {home} versus {away}, and the ball is rolling.',
];

export const HALF_TIME_LEVEL = [
  'Half-time, and nothing to separate the sides at {score}.',
  'The referee calls time on an even first half: {score}.',
  'Level at the break, {score}. Plenty for both managers to think about.',
  "That's the end of the first half and it's all square at {score}.",
  'Honours even at half-time: {score}.',
];
export const HALF_TIME_LEAD = [
  'Half-time: {team} lead {score}.',
  '{team} go in at the break in front, {score}.',
  'The whistle goes for half-time with {team} ahead, {score}.',
  '{opp} have work to do after the break: {team} lead {score}.',
  'Half-time, {score}, and {team} will be the happier side.',
];

export const SECOND_HALF = [
  'We go again: the second half is under way.',
  'The teams are back out and the second half begins.',
  '{team} restart the match for the second half.',
  'Forty-five minutes left to play. The second half kicks off.',
  'Back underway after the interval.',
];

export const FULL_TIME_WIN = [
  'Full-time! {team} win it {score}.',
  "It's all over: {team} beat {opp} {score}.",
  'The final whistle goes and {team} take the points, {score}.',
  'Full-time: {score}, and the night belongs to {team}.',
  '{team} see it out. Final score {score}.',
  'Final whistle. {opp} are beaten, {team} win {score}.',
];
export const FULL_TIME_DRAW = [
  'Full-time: honours even at {score}.',
  'The referee ends it, and the points are shared at {score}.',
  "It's finished {score}. Neither side could find a winner.",
  'Full-time, {score}. A draw it is.',
  'All square at the final whistle: {score}.',
];
export const FULL_TIME_TO_EXTRA = [
  'Ninety minutes are up and it is {score}. Extra time to come!',
  'Level after ninety minutes at {score}: we are going to extra time.',
  'Nothing to choose between them after ninety: {score}, and thirty more minutes to play.',
];

export const EXTRA_TIME = [
  'Extra time begins. Who has the legs for it?',
  'The first half of extra time is under way.',
  'Thirty more minutes. Extra time kicks off.',
];
export const EXTRA_HALF_TIME = [
  'Half-time in extra time: {score}.',
  'A quick turnaround with fifteen minutes left: {score}.',
  'The teams change ends for the last fifteen minutes. It is {score}.',
];
export const EXTRA_SECOND_HALF = [
  'The final fifteen minutes of extra time begin.',
  'Last push now: the second half of extra time is under way.',
  'Fifteen minutes to settle it before penalties.',
];
export const END_EXTRA_TIME = [
  'Extra time ends at {score}. It will be decided from the penalty spot!',
  "Still {score} after 120 minutes. It's penalties!",
  'Nothing more between them after extra time: {score}. A shootout decides it.',
];
export const END_EXTRA_TIME_WIN = [
  'Extra time is over: {team} win it {score}!',
  'The whistle ends extra time and {team} are through, {score}.',
  '{team} survive extra time and win {score}.',
];

export const BUILD_UP = [
  '{p} links play.',
  '{p} keeps it moving for {team}.',
  '{p} switches play to {o}.',
  '{p} finds {o} between the lines.',
  '{p} carries the ball out of defence.',
  '{p} plays a neat one-two with {o}.',
  '{team} pass it around patiently. {p} looks for an opening.',
  '{p} picks out {o} with a long diagonal.',
  '{p} drops deep to collect and turns.',
  '{p} spreads it wide to {o}.',
  '{team} work it down the flank through {p}.',
  '{p} glides past one challenge and lays it off to {o}.',
  '{p} takes the sting out of the game with a calm spell of possession.',
  'Patient from {team}: {p} recycles it to {o}.',
  '{p} threads a pass into {o}.',
  '{p} bursts forward with the ball at feet.',
  '{p} shields it well and wins a little space.',
  '{team} press high, and {p} plays through it.',
  '{p} finds {o} in a pocket of space.',
  '{p} chips it over the top for {o}.',
  '{p} dances past a defender on the touchline.',
  '{team} have settled into a rhythm, with {p} pulling the strings.',
  '{p} looks up and spots {o} making a run.',
  '{p} drives into midfield before releasing {o}.',
  '{p} turns away from pressure and starts the move.',
  '{p} plays it short to {o}, who keeps it ticking over.',
  '{p} skips past a challenge and keeps {team} going.',
  '{p} is everywhere at the moment, demanding the ball.',
  'Lovely touch from {p} to bring down a high ball.',
  '{p} and {o} combine down the right.',
  '{p} and {o} combine down the left.',
  '{team} build from the back through {p}.',
];

export const TACKLE = [
  '{p} stops {o}.',
  '{p} slides in to take the ball off {o}.',
  'Crunching but fair: {p} wins it from {o}.',
  '{p} reads it and steps in front of {o}.',
  'Great defending from {p} to halt {o}.',
  '{p} gets a toe in to deny {o}.',
  '{o} tries to go past {p}, who stands firm.',
  '{p} times the challenge perfectly on {o}.',
  '{p} muscles {o} off the ball.',
  '{o} is closed down quickly by {p}.',
  '{p} tracks back and dispossesses {o}.',
  '{p} wins the duel with {o}.',
  'No way through for {o}: {p} is there.',
  '{p} snuffs out the danger, taking it from {o}.',
  '{p} goes to ground and wins it cleanly from {o}.',
  '{o} runs into a wall named {p}.',
  '{p} nicks it off {o} just as the space opens up.',
  'Strong in the tackle, {p} leaves {o} on the turf, ball won.',
];

export const INTERCEPTION = [
  '{p} intercepts.',
  '{p} reads the pass and cuts it out.',
  '{p} steps in to intercept the ball meant for {o}.',
  'The pass towards {o} is cut out by {p}.',
  'Good anticipation from {p} to break up the move.',
  '{p} sniffs out the through ball.',
  '{p} gets across to cut out the cross.',
  'Alert defending from {p}, who picks off the pass.',
  '{p} heads the long ball away from {o}.',
  '{p} is first to the loose ball.',
  '{p} breaks up the attack in midfield.',
  'The ball towards {o} never arrives: {p} is in the way.',
];

export const SHOT_OFF = [
  '{p} shoots wide.',
  '{p} drags the shot past the post.',
  '{p} lets fly, but it sails over the bar.',
  '{p} tries a curler that bends just wide.',
  '{p} snatches at it and the ball flies off target.',
  'A half-chance for {p}, but the effort is off target.',
  '{p} gets a shot away, but not on target.',
  "{p}'s effort fizzes just past the upright.",
  '{p} goes for goal and misses the target.',
  'Not the best from {p}: the shot is skewed wide.',
  '{p} leans back and blazes it over.',
  '{p} pulls the trigger, but it drifts wide of the far post.',
  'So close! {p} fires inches wide.',
  '{p} tries the outside of the boot. Wide.',
  '{p} shoots on the turn; it goes over.',
  '{p} skies the shot into the stands.',
];
export const SHOT_OFF_BIG = [
  'What a chance! {p} is clean through but puts it wide!',
  '{p} has only the keeper to beat and misses the target!',
  'Huge miss from {p}, unmarked in the six-yard box!',
  "{o}'s cross is perfect, but {p} can't keep the shot down!",
  '{p} should score there, but drags it past the post.',
  'Big chance gone: {p} side-foots wide from close range.',
  'Unbelievable! {p} misses an open goal!',
  '{p} rounds the keeper but the angle is too tight. Wide!',
];
export const SHOT_OFF_HEADER = [
  '{p} rises to meet it, but the header goes over.',
  '{p} glances a header wide.',
  "{o}'s delivery finds {p}, who heads off target.",
  '{p} gets a head on it but cannot direct it on goal.',
  'A free header for {p}, wasted over the bar.',
  '{p} flicks the header just past the post.',
];
export const SHOT_OFF_LONG = [
  '{p} tries one from distance. Well over.',
  '{p} unleashes from 30 yards, but it flies wide.',
  'Ambitious from {p}: the long-range strike misses the target.',
  '{p} has a pop from outside the box. Off target.',
  '{p} tries a luck shot from range; it is high and wide.',
  'Speculative from {p}, and it ends up in the stands.',
];

export const SHOT_BLOCKED = [
  "{p}'s shot is blocked by {o}.",
  '{o} throws a body in front of the shot from {p}.',
  '{p} shoots, but {o} blocks it.',
  "Brave from {o}, blocking {p}'s effort.",
  "{p}'s strike deflects off {o}.",
  '{o} gets in the way of the shot from {p}.',
  "{p} lines it up, but {o}'s block is superb.",
  "{p}'s effort crashes into the defensive wall of bodies.",
  "{o} slides across to block from {p}.",
  "The shot from {p} never gets through: {o} is there.",
  "Charged down! {o} blocks {p}'s shot.",
  '{p} shoots from the edge of the box; {o} blocks.',
];

export const WOODWORK = [
  "Off the post! {p} is denied by the woodwork!",
  "{p} hits the bar! So close for {team}!",
  "The crossbar comes to {opp}'s rescue after {p}'s strike!",
  "{p} rattles the post with a fierce drive!",
  "Agonising for {p}: the shot clips the upright and goes out.",
  "Woodwork! {p}'s effort smacks against the post.",
  "{p} curls it against the bar!",
  "{p} beats the keeper but not the post!",
];

export const SAVE = [
  '{gk} saves a shot from {p}.',
  '{gk} gathers the effort from {p}.',
  "{p} tests {gk}, who holds on.",
  "{gk} gets down well to stop {p}'s shot.",
  "{gk} is equal to the strike from {p}.",
  'Comfortable save for {gk} from {p}.',
  "{gk} pushes {p}'s shot round the post.",
  "{p}'s drive is straight at {gk}.",
  "{gk} beats away the effort from {p}.",
  "{gk} parries {p}'s strike to safety.",
  "{p} forces {gk} into a save.",
  "{gk} watches it all the way into the gloves. {p} denied.",
  "{p} goes low; {gk} goes lower.",
  "{gk} tips {p}'s shot over the bar.",
];
export const SAVE_BIG = [
  'What a save! {gk} denies {p} from point-blank range!',
  "Incredible reflexes from {gk} to keep out {p}!",
  "{p} looks certain to score, but {gk} produces a stunning stop!",
  "{gk} makes the body big and blocks {p} in the one-on-one!",
  "Fingertip save! {gk} keeps out {p}'s curler!",
  "{o} sets up {p}, but {gk} makes a world-class save!",
  "{gk} flies across goal to deny {p}!",
  "Huge stop from {gk}! {p} can't believe it.",
  "{gk} stands tall and smothers {p}'s close-range effort!",
  "{p}'s header is destined for the corner until {gk} claws it away!",
];

export const CORNER = [
  'Corner to {team}.',
  '{team} win a corner.',
  "{p}'s cross is turned behind for a corner.",
  'It deflects behind: corner for {team}.',
  '{team} force a corner on the left.',
  '{team} force a corner on the right.',
  '{o} has to concede a corner.',
  'Another corner for {team}. They are building pressure.',
  'The ball is cleared behind. {team} have a corner.',
  "{team} will take a corner after {o}'s clearance.",
  'Corner kick to {team}. Bodies forward.',
  'A dangerous ball in is put behind. Corner to {team}.',
];
export const CORNER_CLEARED = [
  '{p} swings in the corner, but it is headed clear.',
  'The corner from {p} is cleared at the near post.',
  '{p} takes the corner short, but nothing comes of it.',
  "{p}'s corner is too long and goes out.",
  'The keeper punches away the corner from {p}.',
  "{o} rises to head away {p}'s corner.",
  "{p}'s in-swinging corner is cleared by {o}.",
  "Poor delivery from {p}, and {opp} clear.",
];

export const FOUL = [
  '{p} brings down {o}.',
  'Foul by {p} on {o}.',
  '{p} catches {o} late. Free kick.',
  '{p} pulls back {o}, and the referee blows.',
  'The referee spots a push from {p} on {o}.',
  '{o} goes down under the challenge from {p}. Free kick.',
  '{p} clips the heels of {o}.',
  'Cynical from {p}, who trips {o} to stop the counter.',
  '{p} goes through the back of {o}.',
  '{p} is penalised for a high boot on {o}.',
  '{o} is fouled by {p} in midfield.',
  '{p} leans into {o} and gives away a free kick.',
  'Free kick to {opp}: {p} on {o}.',
  'A clumsy challenge from {p} on {o}.',
  '{p} and {o} tangle, and the referee gives the foul against {p}.',
  '{o} is chopped down by {p}.',
];
export const FREE_KICK_SHOT_INTRO = [
  'Free kick in a dangerous position for {team}. {p} stands over it.',
  '{p} lines up the free kick from just outside the box.',
  "{team} have a free kick within shooting range. {p} fancies it.",
  'A set-piece chance for {team}, and {p} will take it.',
];

export const OFFSIDE = [
  '{p} is flagged offside.',
  'The flag goes up against {p}.',
  '{p} timed the run a fraction too early. Offside.',
  '{o} finds {p}, but the assistant rules offside.',
  'Offside: {p} strayed beyond the last defender.',
  "{team}'s move breaks down as {p} is caught offside.",
  '{opp} catch {p} with a well-drilled offside trap.',
  '{p} is through, but the flag is up.',
  "Tight call, but {p} is given offside.",
  '{p} goes too soon and is pulled up for offside.',
  'The linesman raises the flag. {p} offside again.',
  '{p} drifts offside as {o} looks to play the pass.',
];

export const YELLOW = [
  '{p} is booked for the foul on {o}.',
  'Yellow card: {p} goes into the book.',
  'The referee shows {p} a yellow card.',
  '{p} picks up a booking for that challenge on {o}.',
  'A yellow for {p}, who has to be careful now.',
  '{p} is cautioned for a cynical trip.',
  "That's a booking for {p}: late on {o}.",
  '{p} sees yellow for persistent fouling.',
  'Into the book goes {p} after bringing down {o}.',
  '{p} is shown a yellow card for stopping the counter-attack.',
  'The referee reaches for the cards: yellow for {p}.',
  '{p} protests, but the yellow card stands.',
];
export const SECOND_YELLOW = [
  'Second yellow! {p} is sent off, and {team} are down to ten!',
  "{p} already had a booking, and that's red! Off goes {p}.",
  'Red card! A second yellow for {p}, and {team} have ten men.',
  'The referee shows a second yellow to {p}. Off!',
  '{p} walks: two yellow cards, and {team} must play on with ten.',
  "That's a second caution for {p}, and a red card follows.",
];
export const STRAIGHT_RED = [
  'Straight red card! {p} is sent off for the challenge on {o}!',
  "{p} sees red! A reckless lunge on {o}, and {team} are down to ten.",
  'The referee does not hesitate: {p} is off for denying a clear chance!',
  'Red card for {p}! A dangerous tackle on {o}.',
  "{p} is dismissed! {team} will have to dig deep.",
];

export const PENALTY_AWARDED = [
  'Penalty! {o} is brought down in the box by {p}!',
  'The referee points to the spot: {p} fouled {o}!',
  "Penalty to {team}! {p} clips {o}'s heels in the area.",
  'Handball by {p}! The referee gives a penalty.',
  "{o} is tripped by {p} and it's a penalty!",
  'Spot kick! {p} goes to ground and takes out {o}.',
  'No doubt about it: penalty, after {p} bundles over {o}.',
  'Penalty! {p} catches {o} as the ball is struck.',
];
export const PENALTY_GOAL = [
  '{p} sends {gk} the wrong way from the spot!',
  '{p} smashes the penalty into the roof of the net!',
  'Cool as you like: {p} rolls the penalty into the corner!',
  '{p} steps up and buries it!',
  '{gk} guesses right, but the penalty from {p} is too good!',
  '{p} chips it down the middle from the spot!',
  'Penalty scored! {p} makes no mistake.',
  '{p} waits for {gk} to move and slots it home!',
];
export const PENALTY_SAVED = [
  'Saved! {gk} keeps out the penalty from {p}!',
  "{gk} dives the right way and stops {p}'s spot kick!",
  "What a moment for {gk}: the penalty from {p} is saved!",
  "{p}'s penalty is too close to {gk}, who parries it away!",
  "{gk} the hero! Penalty saved from {p}!",
  "{gk} reads {p} perfectly and pushes the penalty wide!",
];
export const PENALTY_MISS = [
  '{p} blazes the penalty over the bar!',
  '{p} drags the penalty wide of the post!',
  'Off the post! {p} misses from the spot!',
  '{p} slips at the moment of the strike, and the penalty sails over!',
  "{p} goes for power and the penalty flies over.",
];

export const SHOOTOUT_START = [
  'The penalty shootout is about to begin. {home} against {away}, five kicks each.',
  'Penalties, then. The players link arms on the halfway line.',
  "It's down to a shootout. Nerves of steel required.",
];
export const SHOOTOUT_GOAL = [
  '{p} scores.',
  '{p} sends {gk} the wrong way.',
  '{p} buries it in the bottom corner.',
  '{p} makes no mistake.',
  "{p}'s penalty is struck into the top corner.",
  '{p} scores with a stutter in the run-up.',
  '{p} goes down the middle. Scored.',
  'Calm from {p}: in it goes.',
  '{p} rifles it in.',
  '{p} picks the left corner and scores.',
  '{p} picks the right corner and scores.',
  '{p} keeps the nerve and scores.',
  '{p} hits it high. {gk} has no chance.',
  'Scored by {p}, and the pressure shifts.',
  '{p} waits, {gk} moves, goal.',
  '{p} drills it low, and it is in.',
];
export const SHOOTOUT_SAVED = [
  '{gk} saves from {p}!',
  'Saved! {gk} denies {p}!',
  '{gk} guesses right and stops {p}!',
  "{p}'s kick is pushed away by {gk}!",
  '{gk} stands up and blocks {p}!',
  'Huge save from {gk}, low to stop {p}!',
  "{gk} gets a strong hand to {p}'s penalty!",
  '{p} goes for the corner, {gk} gets there!',
];
export const SHOOTOUT_MISS = [
  '{p} misses! Over the bar!',
  "{p} hits the post!",
  '{p} drags it wide!',
  '{p} slices it past the post!',
  "{p}'s penalty clips the bar and goes over!",
  '{p} blasts it high into the stand!',
];
export const SHOOTOUT_END = [
  '{team} win the shootout {n}!',
  '{team} hold their nerve to win {n} on penalties!',
  "It's {team} who go through, {n} on penalties!",
  'The shootout ends {n}. {team} celebrate!',
];

/** Goal lines are built from a lead (the match situation), the finish and the assist. */
export const GOAL_LEAD = {
  opener: [
    'GOAL! The deadlock is broken!',
    'GOAL! {team} take the lead!',
    'GOAL! First blood to {team}!',
    'GOAL! {team} are in front!',
    'GOAL! The opener arrives!',
    'GOAL! {team} strike first!',
  ],
  equaliser: [
    'GOAL! {team} are level!',
    'GOAL! The equaliser!',
    "GOAL! {team} pull it back to {score}!",
    'GOAL! All square again!',
    'GOAL! {team} hit back!',
    'GOAL! Game on, it is {score}!',
  ],
  goAhead: [
    'GOAL! {team} edge ahead, {score}!',
    'GOAL! {team} nose in front!',
    'GOAL! {team} have the lead now, {score}!',
    'GOAL! {team} move ahead!',
    'GOAL! The balance tips towards {team}!',
  ],
  extend: [
    'GOAL! {team} extend the lead!',
    "GOAL! It's {score} now!",
    'GOAL! {team} pull further clear!',
    'GOAL! Another one for {team}!',
    "GOAL! {opp} are in trouble, it's {score}!",
    'GOAL! {team} are running riot!',
  ],
  consolation: [
    'GOAL! A goal back for {team}!',
    'GOAL! {team} reduce the arrears, {score}!',
    'GOAL! Hope for {team}!',
    'GOAL! {team} are not done yet!',
    'GOAL! {team} pull one back!',
  ],
  late: [
    'GOAL! Late drama!',
    'GOAL! At the death!',
    'GOAL! A late, late goal!',
    'GOAL! Scenes in the closing minutes!',
    'GOAL! Right at the end!',
  ],
  brace: [
    'GOAL! {p} has a second!',
    'GOAL! Two for {p}!',
    'GOAL! {p} again!',
    'GOAL! A brace for {p}!',
  ],
  hatTrick: [
    'GOAL! Hat-trick for {p}!',
    'GOAL! {p} completes the hat-trick!',
    'GOAL! Three for {p}! Take a bow!',
  ],
} as const;

export type GoalLead = keyof typeof GOAL_LEAD;

export const GOAL_FINISH = {
  big: [
    '{p} slots it past {gk}.',
    '{p} taps in from close range.',
    '{p} rounds {gk} and rolls it into the empty net.',
    '{p} side-foots it home calmly.',
    '{p} keeps a cool head one-on-one with {gk}.',
    '{p} finishes into the bottom corner.',
    '{p} lifts it over the onrushing {gk}.',
    '{p} sweeps it in first time.',
  ],
  normal: [
    '{p} fires low into the corner.',
    '{p} drills it past {gk}.',
    '{p} curls it beyond {gk}.',
    '{p} finds the far corner.',
    '{p} turns and shoots, and it flies in.',
    '{p} beats {gk} at the near post.',
    '{p} strikes it sweetly into the net.',
    '{p} finishes off a flowing move.',
    '{p} smashes it in off the underside of the bar.',
  ],
  long: [
    '{p} unleashes a thunderbolt from 25 yards!',
    'A stunning strike from distance by {p}!',
    '{p} curls one into the top corner from outside the box!',
    '{p} catches it perfectly from long range; {gk} has no chance!',
    'What a hit from {p}, a rocket into the roof of the net!',
    '{p} lets fly from distance and it dips over {gk}!',
  ],
  header: [
    '{p} heads it in!',
    '{p} rises highest and nods it home.',
    '{p} glances a header into the far corner.',
    '{p} powers a header past {gk}.',
    '{p} meets it with a bullet header.',
    '{p} gets ahead of the defender and heads in.',
    'A diving header from {p}!',
  ],
  freekick: [
    '{p} curls the free kick over the wall and in!',
    '{p} whips the free kick into the top corner!',
    "{p}'s free kick beats the wall and {gk}!",
    'A wonderful free kick from {p}!',
    '{p} drives the free kick low under the wall!',
  ],
  generic: [
    '{p} scores.',
    '{p} finds the net.',
    '{p} puts it away.',
    '{p} makes it count.',
  ],
} as const;

export type GoalFinish = keyof typeof GOAL_FINISH;

export const GOAL_ASSIST = [
  'Superb ball from {o}.',
  '{o} with the assist.',
  'Lovely work by {o} to set it up.',
  '{o} picked out the run perfectly.',
  'Great vision from {o}.',
  'The pass from {o} was inch-perfect.',
  '{o} did the hard work.',
  "Credit to {o} for the delivery.",
  '{o} laid it on a plate.',
  '{o} carved the defence open.',
  'Assisted by {o}.',
  'What a cross from {o}!',
];
export const GOAL_CORNER_ASSIST = [
  "From {o}'s corner.",
  '{o} delivered the corner.',
  "{o}'s set piece was perfect.",
  'The corner from {o} found the target.',
];
