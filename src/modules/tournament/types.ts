import { TournamentFormat, TournamentStatus, MatchStatus, MatchEventType } from '@prisma/client';
import type { LiveMatchItem } from '@/modules/simulation/replay-types';

export interface TeamReadinessDetail {
  teamId: string;
  teamName: string;
  badge: string | null;
  hasLineup: boolean;
  isSubmitted: boolean;
  isLocked: boolean;
  isValid: boolean;
  playerCount: number;
  averageRating?: number;
}

export interface TournamentReadinessResult {
  isReady: boolean;
  issues: string[];
  /** The issues about the room itself rather than one team's lineup. */
  roomIssues: string[];
  roomStatus: string;
  tradingWindowStatus: string;
  totalTeams: number;
  teams: TeamReadinessDetail[];
}

export interface MatchEventItem {
  id: string;
  minute: number;
  eventType: MatchEventType;
  teamId: string;
  teamName: string;
  playerId?: string | null;
  playerName?: string | null;
  playerPhotoUrl?: string | null;
  assistPlayerId?: string | null;
  assistPlayerName?: string | null;
  description: string;
}

export interface MatchStatisticsItem {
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

export interface MatchDetailItem {
  id: string;
  tournamentId: string;
  roundNumber: number;
  matchOrder: number;
  stage: string;
  homeTeamId: string;
  homeTeamName: string;
  homeTeamBadge: string | null;
  awayTeamId: string;
  awayTeamName: string;
  awayTeamBadge: string | null;
  homeScore: number;
  awayScore: number;
  homePenaltyScore?: number | null;
  awayPenaltyScore?: number | null;
  status: MatchStatus;
  seed?: string | null;
  reportText?: string | null;
  mvpPlayerId?: string | null;
  mvpPlayerName?: string | null;
  simulatedAt?: Date | null;
  createdAt: Date;
  events: MatchEventItem[];
  statistics?: MatchStatisticsItem | null;
  winnerTeamId?: string | null;
}

export interface StandingRow {
  rank: number;
  teamId: string;
  teamName: string;
  badge: string | null;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: ('W' | 'D' | 'L')[];
}

export interface TopPerformerItem {
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  photoUrl: string | null;
  count: number;
  overallRating?: number;
}

export interface BracketMatch {
  matchId: string;
  roundNumber: number;
  stage: string;
  matchOrder: number;
  homeTeam: {
    id: string;
    name: string;
    badge: string | null;
    score: number;
    penaltyScore?: number | null;
    isWinner: boolean;
  };
  awayTeam: {
    id: string;
    name: string;
    badge: string | null;
    score: number;
    penaltyScore?: number | null;
    isWinner: boolean;
  };
  status: MatchStatus;
  winnerTeamId?: string | null;
}

export interface BracketRound {
  stage: string;
  roundName: string;
  roundNumber: number;
  matches: BracketMatch[];
}

export interface TournamentSnapshot {
  id: string;
  roomId: string;
  roomName: string;
  roomCode: string;
  format: TournamentFormat;
  status: TournamentStatus;
  currentRound: number;
  totalRounds: number;
  championTeamId?: string | null;
  championTeamName?: string | null;
  championTeamBadge?: string | null;
  standings: StandingRow[];
  matches: MatchDetailItem[];
  bracket?: BracketRound[];
  topScorers: TopPerformerItem[];
  topAssists: TopPerformerItem[];
  topRated: TopPerformerItem[];
  /** The match being played right now (its result is not saved until full time). */
  live?: LiveMatchItem | null;
  createdAt: Date;
  updatedAt: Date;
}
