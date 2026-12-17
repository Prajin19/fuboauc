import { MatchEventType } from '@prisma/client';
import type { MatchReplay } from './replay-types';

export interface SimulatedEvent {
  minute: number;
  eventType: MatchEventType;
  teamId: string;
  playerId?: string | null;
  assistPlayerId?: string | null;
  description: string;
}

export interface SimulatedStatistics {
  homePossession: number;
  awayPossession: number;
  homeShots: number;
  awayShots: number;
  homeShotsOnTarget: number;
  awayShotsOnTarget: number;
  homeFouls: number;
  awayFouls: number;
  homeCorners: number;
  awayCorners: number;
  homeOffsides: number;
  awayOffsides: number;
  homeYellowCards: number;
  awayYellowCards: number;
  homeRedCards: number;
  awayRedCards: number;
  homeSaves: number;
  awaySaves: number;
}

export interface MatchSimulationResult {
  homeScore: number;
  awayScore: number;
  homePenaltyScore?: number | null;
  awayPenaltyScore?: number | null;
  events: SimulatedEvent[];
  statistics: SimulatedStatistics;
  reportText: string;
  mvpPlayerId: string;
  /** The public replay: timeline with commentary, match stats and player match ratings. */
  replay: MatchReplay;
}
