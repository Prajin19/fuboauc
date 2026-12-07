export interface ScheduledMatchItem {
  roundNumber: number;
  matchOrder: number;
  stage: string;
  homeTeamId: string;
  awayTeamId: string;
}

/**
 * Generates round-robin league fixtures where every team plays every other team once.
 * Implements the standard circle method (Berger pairing).
 */
export function generateLeagueFixtures(teams: { id: string }[]): ScheduledMatchItem[] {
  const teamList = [...teams];
  const hasGhost = teamList.length % 2 !== 0;

  // If odd, add a dummy/bye entry
  if (hasGhost) {
    teamList.push({ id: '__BYE__' });
  }

  const n = teamList.length;
  const totalRounds = n - 1;
  const matchesPerRound = n / 2;
  const fixtures: ScheduledMatchItem[] = [];

  // Circle method array of indices
  const indices: number[] = teamList.map((_, i) => i);

  for (let round = 1; round <= totalRounds; round++) {
    let matchOrderInRound = 1;

    for (let i = 0; i < matchesPerRound; i++) {
      const homeIdx = indices[i];
      const awayIdx = indices[n - 1 - i];

      const homeTeam = teamList[homeIdx];
      const awayTeam = teamList[awayIdx];

      // Skip byes
      if (homeTeam.id === '__BYE__' || awayTeam.id === '__BYE__') {
        continue;
      }

      // Alternate home/away to ensure balance
      const isSwapped = (round + i) % 2 === 1;

      fixtures.push({
        roundNumber: round,
        matchOrder: matchOrderInRound++,
        stage: 'LEAGUE',
        homeTeamId: isSwapped ? awayTeam.id : homeTeam.id,
        awayTeamId: isSwapped ? homeTeam.id : awayTeam.id,
      });
    }

    // Rotate indices (keeping first element fixed at index 0)
    const fixed = indices[0];
    const rest = indices.slice(1);
    const last = rest.pop()!;
    rest.unshift(last);
    indices.splice(0, indices.length, fixed, ...rest);
  }

  return fixtures;
}


/** Standard bracket seed order for a bracket of `size` (a power of two): 1 v size, then 4 v 5... */
export function bracketSeedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2;
    order = order.flatMap((seed) => [seed, next + 1 - seed]);
  }
  return order;
}

/** Stage of a knockout round by the number of bracket places in it (2 = the final). */
export function knockoutStageName(placesInRound: number, playoff = false): string {
  if (placesInRound === 2) return playoff ? 'PLAYOFF_FINAL' : 'FINAL';
  if (placesInRound === 4) return playoff ? 'PLAYOFF_SEMI' : 'SEMI_FINAL';
  if (placesInRound === 8) return 'QUARTER_FINAL';
  return `ROUND_OF_${placesInRound}`;
}

/** Knockout seeding: best lineup rating first, team id as a stable tie-break. */
export function seedByRating<T extends { id: string; averageRating: number }>(teams: T[]): T[] {
  return [...teams].sort((a, b) => b.averageRating - a.averageRating || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface ResolvedBracket {
  /** Every match whose two teams are known, earliest round first (played or not). */
  matches: ScheduledMatchItem[];
  /** The winner once the final is decided. */
  championId: string | null;
  totalRounds: number;
}

/**
 * Plays out a single-elimination bracket for `seededTeamIds` (best seed first). The bracket
 * is the next power of two at or above the number of teams; the places left over are byes,
 * which the standard seed order gives to the top seeds, so a bye team simply enters the
 * next round. `winnerOf(round, a, b)` returns the winner of an already played match between
 * two teams in that round (undefined while it is not decided). The home team is always the
 * better seed.
 */
export function resolveBracket(
  seededTeamIds: string[],
  winnerOf: (roundNumber: number, a: string, b: string) => string | null | undefined = () => undefined,
  options: { firstRound?: number; playoff?: boolean } = {}
): ResolvedBracket {
  const firstRound = options.firstRound ?? 1;
  const teams = seededTeamIds.length;
  if (teams < 2) return { matches: [], championId: teams === 1 ? seededTeamIds[0] : null, totalRounds: 0 };

  let size = 1;
  while (size < teams) size *= 2;
  const seedOf = new Map(seededTeamIds.map((id, i) => [id, i + 1]));
  const UNDECIDED = '__undecided__';
  let places: Array<string | null> = bracketSeedOrder(size).map((seed) => (seed <= teams ? seededTeamIds[seed - 1] : null));
  const matches: ScheduledMatchItem[] = [];
  let totalRounds = 0;

  for (let round = 1; places.length > 1; round++) {
    totalRounds = round;
    const roundNumber = firstRound + round - 1;
    const stage = knockoutStageName(places.length, options.playoff);
    const next: Array<string | null> = [];
    for (let i = 0; i < places.length; i += 2) {
      const a = places[i];
      const b = places[i + 1];
      if (a === UNDECIDED || b === UNDECIDED) {
        next.push(UNDECIDED);
      } else if (a === null || b === null) {
        next.push(a ?? b); // a bye: the team (if any) goes through
      } else {
        const [home, away] = seedOf.get(a)! < seedOf.get(b)! ? [a, b] : [b, a];
        matches.push({ roundNumber, matchOrder: i / 2 + 1, stage, homeTeamId: home, awayTeamId: away });
        next.push(winnerOf(roundNumber, a, b) ?? UNDECIDED);
      }
    }
    places = next;
  }

  const champion = places[0];
  return { matches, championId: champion && champion !== UNDECIDED ? champion : null, totalRounds };
}

/**
 * Opening knockout fixtures, seeded by average lineup rating: every match whose two teams
 * are already known (round one, plus any later match between two teams with byes).
 */
export function generateKnockoutFixtures(
  teams: { id: string; averageRating: number }[]
): { initialMatches: ScheduledMatchItem[]; totalRounds: number } {
  const { matches, totalRounds } = resolveBracket(seedByRating(teams).map((t) => t.id));
  return { initialMatches: matches, totalRounds };
}

/**
 * Playoff fixtures from the league table (best first): the top four play semi-finals
 * (1st v 4th, 2nd v 3rd); with fewer than four teams the top two meet in the final.
 */
export function generatePlayoffSemiFinals(topTeams: { teamId: string }[], playoffRoundNumber: number): ScheduledMatchItem[] {
  if (topTeams.length < 2) return [];
  const qualifiers = topTeams.slice(0, topTeams.length >= 4 ? 4 : 2).map((t) => t.teamId);
  return resolveBracket(qualifiers, () => undefined, { firstRound: playoffRoundNumber, playoff: true }).matches;
}
