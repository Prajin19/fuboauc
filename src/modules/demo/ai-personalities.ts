import { AiPersonality } from '@prisma/client';

/**
 * How an AI manager in a practice auction values players and bids. Every number is a tendency,
 * not a rule: the strategy (ai-strategy.ts) combines them with the team's squad gaps, money left
 * and the players still to come.
 */
export interface PersonalityProfile {
  personality: AiPersonality;
  label: string;
  /** One line for the setup and live screens. */
  blurb: string;
  /** Share of the starting budget it aims to have spent by the end (0.85-0.95). */
  spendTarget: number;
  /** Players it aims to own (raised later when money is left over). */
  squadTarget: number;
  /** How steeply value rises with quality: above 1 concentrates money on the best players. */
  starPower: number;
  /** Extra value for a player who fills a position its eleven is missing. */
  needWeight: number;
  /** Value of a player who would only be a substitute, relative to a starter. */
  depthWeight: number;
  /** 0-1: how far above its fair value it is willing to go, and how quickly it reacts. */
  aggression: number;
  /** 0-1: chance of a jump bid (more than the minimum raise) when its limit is far above the price. */
  jumpChance: number;
  /** Part of the gap between the price and its limit that a jump bid covers. */
  jumpFraction: number;
  /** 0-1: chance of bidding up a rival who needs the player, when that is safe. */
  rivalry: number;
  /** Reaction time range in milliseconds. */
  thinkMs: [number, number];
}

/**
 * The first seconds of each player on the block are the person's: no AI team opens the bidding
 * on him until they are over, unless the person bids or passes first.
 */
export const OPENING_WINDOW_MS = 5000;

export const PERSONALITY_PROFILES: Record<AiPersonality, PersonalityProfile> = {
  AGGRESSIVE: {
    personality: AiPersonality.AGGRESSIVE,
    label: 'Aggressive',
    blurb: 'Bids early and big, jumps the price and hates losing a player it wants.',
    spendTarget: 0.93,
    squadTarget: 15,
    starPower: 1.4,
    needWeight: 0.7,
    depthWeight: 0.5,
    aggression: 1,
    jumpChance: 0.6,
    jumpFraction: 0.45,
    rivalry: 0.55,
    thinkMs: [600, 1500],
  },
  BUDGET_CONSCIOUS: {
    personality: AiPersonality.BUDGET_CONSCIOUS,
    label: 'Budget-conscious',
    blurb: 'Hunts value, raises in small steps and walks away when a price runs hot.',
    spendTarget: 0.88,
    squadTarget: 16,
    starPower: 1.05,
    needWeight: 0.8,
    depthWeight: 0.65,
    aggression: 0,
    jumpChance: 0.15,
    jumpFraction: 0.3,
    rivalry: 0.35,
    thinkMs: [1400, 3000],
  },
  STAR_FOCUSED: {
    personality: AiPersonality.STAR_FOCUSED,
    label: 'Star-focused',
    blurb: 'Saves its money for the best players and fills the rest of the squad cheaply.',
    spendTarget: 0.92,
    squadTarget: 14,
    starPower: 2.2,
    needWeight: 0.45,
    depthWeight: 0.35,
    aggression: 0.6,
    jumpChance: 0.45,
    jumpFraction: 0.4,
    rivalry: 0.2,
    thinkMs: [800, 2000],
  },
  BALANCED_SQUAD: {
    personality: AiPersonality.BALANCED_SQUAD,
    label: 'Balanced squad',
    blurb: 'Builds every line evenly, values depth and pays most for the gaps in its eleven.',
    spendTarget: 0.9,
    squadTarget: 16,
    starPower: 1.25,
    needWeight: 1,
    depthWeight: 0.75,
    aggression: 0.35,
    jumpChance: 0.3,
    jumpFraction: 0.35,
    rivalry: 0.3,
    thinkMs: [1000, 2400],
  },
};

/** Order personalities are handed out in, so a demo with four or more AI teams has all four. */
export const PERSONALITY_ORDER: AiPersonality[] = [
  AiPersonality.AGGRESSIVE,
  AiPersonality.STAR_FOCUSED,
  AiPersonality.BUDGET_CONSCIOUS,
  AiPersonality.BALANCED_SQUAD,
];

/** Club names for AI teams (made up). */
export const AI_TEAM_NAMES = [
  'Northbridge Athletic',
  'Redhill Rovers',
  'Kingsport United',
  'Ashford Town',
  'Westmere City',
  'Harbour Albion',
  'Ironvale FC',
];

/** The most AI teams a practice auction can have (the catalog can give 9 teams a legal eleven). */
export const MAX_AI_TEAMS = 7;

/** Bot users that captain AI teams: the hyphen keeps registration from ever producing the name. */
export function botUsername(slot: number): string {
  return `ai-manager-${slot}`;
}
