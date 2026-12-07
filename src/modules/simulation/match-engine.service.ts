import { MatchEventType, PlayerPosition } from '@prisma/client';
import { MatchSimulationResult, SimulatedEvent, SimulatedStatistics } from './types';

export interface SimTeamPlayer {
  id: string;
  name: string;
  overallRating: number;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  goalkeeperRating: number;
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

class PRNG {
  private s: number;
  constructor(seedStr?: string) {
    if (seedStr) {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < seedStr.length; i++) {
        h = Math.imul(h ^ seedStr.charCodeAt(i), 16777619);
      }
      this.s = h >>> 0;
    } else {
      this.s = Math.floor(Math.random() * 0xffffffff);
    }
  }
  next(): number {
    this.s |= 0;
    this.s = (this.s + 0x9e3779b9) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
  }
}

function sampleWeighted<T>(items: T[], getWeight: (item: T) => number, rng: PRNG): T {
  const total = items.reduce((sum, item) => sum + Math.max(1, getWeight(item)), 0);
  let threshold = rng.next() * total;
  for (const item of items) {
    threshold -= Math.max(1, getWeight(item));
    if (threshold <= 0) return item;
  }
  return items[items.length - 1];
}

const GOAL_TEMPLATES = [
  '{scorer} breaks the deadlock with a clinical finish into the bottom corner after a sublime pass from {assist}!',
  '{scorer} hammers an unstoppable strike into the top corner! Assisted by {assist}.',
  'GOAL! {scorer} rises highest in the box to nod home an inch-perfect cross from {assist}.',
  '{scorer} shows dazzling footwork inside the penalty area before slotting past the keeper! Setup by {assist}.',
  '{scorer} capitalizes on a swift counterattack to bury the ball into the back of the net after great vision from {assist}.',
  'A thunderous first-time volley from {scorer} flies into the roof of the net! {assist} with the delivery.',
  '{scorer} calmly rounds the goalkeeper and taps into an empty net following a defense-splitting through ball by {assist}.',
];

const UNASSISTED_GOAL_TEMPLATES = [
  '{scorer} pounces on a loose ball and curls a magnificent solo effort into the top corner!',
  '{scorer} intercepts the clearance, beats two defenders, and drills a venomous strike into the net!',
  'Spectacular solo goal! {scorer} dribbles past the entire backline and finishes with ice in their veins.',
  '{scorer} unleashes an absolute rocket from 30 yards out that leaves the goalkeeper with no chance!',
];

const SAVE_TEMPLATES = [
  '{gk} makes a world-class reflex save to deny a point-blank header from {attacker}!',
  '{gk} dives full stretch to tip a curling effort from {attacker} around the post!',
  'Brilliant goalkeeping! {gk} rushes off their line to smother the shot from {attacker} in a 1-on-1 duel.',
  '{gk} produces a stunning fingertip save to push {attacker}’s fierce drive over the crossbar!',
];

const CARD_TEMPLATES = [
  '{player} receives a yellow card for a late, cynical tactical challenge in midfield.',
  '{player} goes into the referee’s book after a reckless sliding tackle on the wing.',
  '{player} is shown a yellow card for persistent infringement and shirt pulling.',
  '{player} is booked after halting a dangerous counterattack with a trip from behind.',
];

/**
 * Realistic Football Match Simulation Engine.
 */
export function simulateFootballMatch(
  homeTeam: SimTeamInput,
  awayTeam: SimTeamInput,
  isKnockout = false,
  seed?: string
): MatchSimulationResult {
  const rng = new PRNG(seed);

  // 1. Calculate Midfield Control & Possession
  const homeAdvantage = 1.04; // +4% home soil advantage
  const homeMidfieldEff = homeTeam.midfieldRating * homeAdvantage;
  const awayMidfieldEff = awayTeam.midfieldRating;
  const totalMidfield = homeMidfieldEff + awayMidfieldEff;

  const rawPossession = Math.round((homeMidfieldEff / totalMidfield) * 100);
  // Possession variance
  const possessionJitter = Math.round((rng.next() - 0.5) * 6);
  const homePossession = Math.min(65, Math.max(35, rawPossession + possessionJitter));
  const awayPossession = 100 - homePossession;

  // 2. Identify Goalkeepers and Outfield Players
  const homeGk =
    homeTeam.players.find((p) => p.isGoalkeeper || p.primaryPosition === PlayerPosition.GK) ??
    homeTeam.players[0];
  const awayGk =
    awayTeam.players.find((p) => p.isGoalkeeper || p.primaryPosition === PlayerPosition.GK) ??
    awayTeam.players[0];

  const homeOutfield = homeTeam.players.filter((p) => p.id !== homeGk.id);
  const awayOutfield = awayTeam.players.filter((p) => p.id !== awayGk.id);

  // 3. Compute Chances / Shots
  const homeAttackAdv = (homeTeam.attackingRating - awayTeam.defensiveRating) / 10;
  const awayAttackAdv = (awayTeam.attackingRating - homeTeam.defensiveRating) / 10;

  const homeChancesCount = Math.min(
    18,
    Math.max(5, Math.round(7 + (homePossession / 100) * 8 + homeAttackAdv + (rng.next() - 0.5) * 4))
  );
  const awayChancesCount = Math.min(
    18,
    Math.max(5, Math.round(7 + (awayPossession / 100) * 8 + awayAttackAdv + (rng.next() - 0.5) * 4))
  );

  const events: SimulatedEvent[] = [];
  let homeScore = 0;
  let awayScore = 0;
  let homeShotsOnTarget = 0;
  let awayShotsOnTarget = 0;
  let homeSaves = 0;
  let awaySaves = 0;

  // Player scoring weights
  const getScoringWeight = (p: SimTeamPlayer) => {
    let multiplier = 1;
    if (['ST', 'LW', 'RW'].includes(p.assignedPosition)) multiplier = 4;
    else if (['CAM', 'CM'].includes(p.assignedPosition)) multiplier = 2;
    else if (['CDM', 'CB', 'LB', 'RB'].includes(p.assignedPosition)) multiplier = 0.5;
    return p.shooting * 1.5 + p.overallRating * multiplier;
  };

  const getAssistWeight = (p: SimTeamPlayer) => {
    let multiplier = 1;
    if (['CAM', 'CM', 'LW', 'RW'].includes(p.assignedPosition)) multiplier = 3;
    else if (['LB', 'RB'].includes(p.assignedPosition)) multiplier = 1.5;
    return p.passing * 1.5 + p.dribbling * 0.8;
  };

  // 4. Resolve Home Chances
  for (let i = 0; i < homeChancesCount; i++) {
    const minute = Math.min(90, Math.max(1, Math.floor(rng.next() * 90) + 1));
    const attacker = sampleWeighted(homeOutfield, getScoringWeight, rng);

    // On-target check (approx 35% - 55%)
    const onTargetProb = 0.35 + (attacker.shooting / 100) * 0.2;
    const isOnTarget = rng.next() < onTargetProb;

    if (isOnTarget) {
      homeShotsOnTarget++;

      // Goal vs Save calculation
      const strikerFinish = attacker.shooting * 1.1 + attacker.overallRating * 0.5;
      const gkDefense = (awayGk.goalkeeperRating || awayGk.overallRating) * 1.45;
      const goalProbability = Math.min(
        0.38,
        Math.max(0.08, (strikerFinish / (strikerFinish + gkDefense)) * 0.48)
      );

      if (rng.next() < goalProbability) {
        homeScore++;
        const hasAssist = rng.next() < 0.8 && homeOutfield.length > 1;
        let assistPlayer: SimTeamPlayer | null = null;
        if (hasAssist) {
          const assistPool = homeOutfield.filter((p) => p.id !== attacker.id);
          assistPlayer = sampleWeighted(assistPool, getAssistWeight, rng);
        }

        const template = assistPlayer
          ? GOAL_TEMPLATES[Math.floor(rng.next() * GOAL_TEMPLATES.length)]
          : UNASSISTED_GOAL_TEMPLATES[Math.floor(rng.next() * UNASSISTED_GOAL_TEMPLATES.length)];

        const desc = template
          .replace('{scorer}', attacker.name)
          .replace('{assist}', assistPlayer ? assistPlayer.name : '');

        events.push({
          minute,
          eventType: MatchEventType.GOAL,
          teamId: homeTeam.id,
          playerId: attacker.id,
          assistPlayerId: assistPlayer?.id,
          description: desc,
        });
      } else {
        // Save
        awaySaves++;
        const template = SAVE_TEMPLATES[Math.floor(rng.next() * SAVE_TEMPLATES.length)];
        const desc = template.replace('{gk}', awayGk.name).replace('{attacker}', attacker.name);

        events.push({
          minute,
          eventType: MatchEventType.SAVE,
          teamId: awayTeam.id,
          playerId: awayGk.id,
          description: desc,
        });
      }
    }
  }

  // 5. Resolve Away Chances
  for (let i = 0; i < awayChancesCount; i++) {
    const minute = Math.min(90, Math.max(1, Math.floor(rng.next() * 90) + 1));
    const attacker = sampleWeighted(awayOutfield, getScoringWeight, rng);

    const onTargetProb = 0.35 + (attacker.shooting / 100) * 0.2;
    const isOnTarget = rng.next() < onTargetProb;

    if (isOnTarget) {
      awayShotsOnTarget++;

      const strikerFinish = attacker.shooting * 1.1 + attacker.overallRating * 0.5;
      const gkDefense = (homeGk.goalkeeperRating || homeGk.overallRating) * 1.45;
      const goalProbability = Math.min(
        0.38,
        Math.max(0.08, (strikerFinish / (strikerFinish + gkDefense)) * 0.48)
      );

      if (rng.next() < goalProbability) {
        awayScore++;
        const hasAssist = rng.next() < 0.8 && awayOutfield.length > 1;
        let assistPlayer: SimTeamPlayer | null = null;
        if (hasAssist) {
          const assistPool = awayOutfield.filter((p) => p.id !== attacker.id);
          assistPlayer = sampleWeighted(assistPool, getAssistWeight, rng);
        }

        const template = assistPlayer
          ? GOAL_TEMPLATES[Math.floor(rng.next() * GOAL_TEMPLATES.length)]
          : UNASSISTED_GOAL_TEMPLATES[Math.floor(rng.next() * UNASSISTED_GOAL_TEMPLATES.length)];

        const desc = template
          .replace('{scorer}', attacker.name)
          .replace('{assist}', assistPlayer ? assistPlayer.name : '');

        events.push({
          minute,
          eventType: MatchEventType.GOAL,
          teamId: awayTeam.id,
          playerId: attacker.id,
          assistPlayerId: assistPlayer?.id,
          description: desc,
        });
      } else {
        // Save
        homeSaves++;
        const template = SAVE_TEMPLATES[Math.floor(rng.next() * SAVE_TEMPLATES.length)];
        const desc = template.replace('{gk}', homeGk.name).replace('{attacker}', attacker.name);

        events.push({
          minute,
          eventType: MatchEventType.SAVE,
          teamId: homeTeam.id,
          playerId: homeGk.id,
          description: desc,
        });
      }
    }
  }

  // 6. Yellow & Red Cards
  const homeCardsCount = Math.floor(rng.next() * 3); // 0 - 2
  const awayCardsCount = Math.floor(rng.next() * 3); // 0 - 2

  for (let i = 0; i < homeCardsCount; i++) {
    const minute = Math.floor(rng.next() * 85) + 5;
    const player = sampleWeighted(homeOutfield, (p) => p.physical + p.defending, rng);
    const template = CARD_TEMPLATES[Math.floor(rng.next() * CARD_TEMPLATES.length)];
    events.push({
      minute,
      eventType: MatchEventType.YELLOW_CARD,
      teamId: homeTeam.id,
      playerId: player.id,
      description: template.replace('{player}', player.name),
    });
  }

  for (let i = 0; i < awayCardsCount; i++) {
    const minute = Math.floor(rng.next() * 85) + 5;
    const player = sampleWeighted(awayOutfield, (p) => p.physical + p.defending, rng);
    const template = CARD_TEMPLATES[Math.floor(rng.next() * CARD_TEMPLATES.length)];
    events.push({
      minute,
      eventType: MatchEventType.YELLOW_CARD,
      teamId: awayTeam.id,
      playerId: player.id,
      description: template.replace('{player}', player.name),
    });
  }

  // Sort events chronologically by minute
  events.sort((a, b) => a.minute - b.minute);

  // 7. Penalty Shootout for Knockout Matches ending in a draw
  let homePenaltyScore: number | null = null;
  let awayPenaltyScore: number | null = null;

  if (isKnockout && homeScore === awayScore) {
    let hPens = 0;
    let aPens = 0;

    // Regular 5 penalties
    for (let round = 1; round <= 5; round++) {
      const hShooter = homeOutfield[(round - 1) % homeOutfield.length];
      const aShooter = awayOutfield[(round - 1) % awayOutfield.length];

      // 75% baseline penalty conversion
      const hScored = rng.next() < 0.75 + (hShooter.shooting / 100) * 0.1;
      const aScored = rng.next() < 0.75 + (aShooter.shooting / 100) * 0.1;

      if (hScored) {
        hPens++;
        events.push({
          minute: 120 + round,
          eventType: MatchEventType.PENALTY_GOAL,
          teamId: homeTeam.id,
          playerId: hShooter.id,
          description: `PENALTY! ${hShooter.name} calmly converts in the shootout.`,
        });
      } else {
        events.push({
          minute: 120 + round,
          eventType: MatchEventType.PENALTY_MISS,
          teamId: homeTeam.id,
          playerId: hShooter.id,
          description: `PENALTY SAVED! ${awayGk.name} denies ${hShooter.name}!`,
        });
      }

      if (aScored) {
        aPens++;
        events.push({
          minute: 120 + round,
          eventType: MatchEventType.PENALTY_GOAL,
          teamId: awayTeam.id,
          playerId: aShooter.id,
          description: `PENALTY! ${aShooter.name} buries the spot kick.`,
        });
      } else {
        events.push({
          minute: 120 + round,
          eventType: MatchEventType.PENALTY_MISS,
          teamId: awayTeam.id,
          playerId: aShooter.id,
          description: `PENALTY MISSED! ${aShooter.name} sends the effort wide!`,
        });
      }
    }

    // Sudden death if tied
    let suddenRound = 6;
    while (hPens === aPens) {
      const hShooter = homeOutfield[(suddenRound - 1) % homeOutfield.length];
      const aShooter = awayOutfield[(suddenRound - 1) % awayOutfield.length];

      const hScored = rng.next() < 0.72;
      const aScored = rng.next() < 0.72;

      if (hScored) hPens++;
      if (aScored) aPens++;
      suddenRound++;

      // Safety escape
      if (suddenRound > 15) {
        hPens += 1;
        break;
      }
    }

    homePenaltyScore = hPens;
    awayPenaltyScore = aPens;
  }

  // 8. Player of the Match (MVP) Selection
  const allPlayers = [...homeTeam.players, ...awayTeam.players];
  const playerScores = new Map<string, number>();

  for (const p of allPlayers) {
    playerScores.set(p.id, p.overallRating * 0.05);
  }

  for (const ev of events) {
    if (!ev.playerId) continue;
    const current = playerScores.get(ev.playerId) || 0;
    if (ev.eventType === MatchEventType.GOAL) playerScores.set(ev.playerId, current + 3.0);
    else if (ev.eventType === MatchEventType.SAVE) playerScores.set(ev.playerId, current + 1.2);
    if (ev.assistPlayerId) {
      const aCurrent = playerScores.get(ev.assistPlayerId) || 0;
      playerScores.set(ev.assistPlayerId, aCurrent + 1.8);
    }
  }

  let mvpPlayer = allPlayers[0];
  let highestRating = -1;
  for (const p of allPlayers) {
    const score = playerScores.get(p.id) || 0;
    if (score > highestRating) {
      highestRating = score;
      mvpPlayer = p;
    }
  }

  // 9. Match Statistics
  const statistics: SimulatedStatistics = {
    homePossession,
    awayPossession,
    homeShots: homeChancesCount,
    awayShots: awayChancesCount,
    homeShotsOnTarget,
    awayShotsOnTarget,
    homeFouls: Math.floor(rng.next() * 8) + 6,
    awayFouls: Math.floor(rng.next() * 8) + 6,
    homeCorners: Math.floor(rng.next() * 6) + 2,
    awayCorners: Math.floor(rng.next() * 6) + 2,
    homeOffsides: Math.floor(rng.next() * 4),
    awayOffsides: Math.floor(rng.next() * 4),
    homeYellowCards: homeCardsCount,
    awayYellowCards: awayCardsCount,
    homeRedCards: 0,
    awayRedCards: 0,
    homeSaves,
    awaySaves,
  };

  // 10. Generate Sports Journalism Match Report
  let headline = '';
  if (homeScore > awayScore) {
    headline = `${homeTeam.name} Secure ${homeScore}-${awayScore} Victory Over ${awayTeam.name}`;
  } else if (awayScore > homeScore) {
    headline = `${awayTeam.name} Triumph in ${homeScore}-${awayScore} Thriller Against ${homeTeam.name}`;
  } else if (homePenaltyScore !== null && awayPenaltyScore !== null) {
    const penWinner = homePenaltyScore > awayPenaltyScore ? homeTeam.name : awayTeam.name;
    headline = `${penWinner} Edge Nail-Biting Penalty Shootout (${homePenaltyScore}-${awayPenaltyScore}) After ${homeScore}-${awayScore} Stalemate`;
  } else {
    headline = `Spoils Shared as ${homeTeam.name} and ${awayTeam.name} Battle to ${homeScore}-${awayScore} Draw`;
  }

  const reportText = `${headline}.

A fiercely contested tactical encounter unfolded as ${homeTeam.name} (${homePossession}% possession) squared off against ${awayTeam.name} (${awayPossession}% possession). Both sides exhibited high-caliber football, generating ${homeChancesCount + awayChancesCount} total goalmouth opportunities.

${mvpPlayer.name} stood out with an exceptional commanding performance, earning the Player of the Match honors with decisive influence in the crucial moments of the contest.`;

  return {
    homeScore,
    awayScore,
    homePenaltyScore,
    awayPenaltyScore,
    events,
    statistics,
    reportText,
    mvpPlayerId: mvpPlayer.id,
  };
}
