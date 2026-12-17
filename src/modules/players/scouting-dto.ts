import { PlayerPosition } from '@prisma/client';

/**
 * Public Scouting Player DTO: biography, positions and catalog price only. No rating of any kind
 * (overall, stats, position ratings, set-piece columns) or price tier ever reaches users: they
 * would turn the catalog into a buying guide.
 */
export interface ScoutingPlayerDto {
  id: string;
  name: string;
  displayName: string;
  fullName: string;
  photoUrl: string | null;
  imageUrl: string | null;
  primaryPosition: PlayerPosition;
  /** His Best Fit (same as primaryPosition). */
  bestFit: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  secondaryPositions: PlayerPosition[];
  nationality: string | null;
  /** flag-icons country code ("ar", "gb-eng"), for the flag behind the auction lot card. */
  nationalityCode: string | null;
  age: number | null;
  activeYears: string | null;
  careerStatus: string;
  previousClubs: any;
  bio: string | null;
  shortBio: string | null;
  basePrice: number;
}

/** Maps a Player record to the public ScoutingPlayerDto. */
export function toScoutingPlayerDto(
  player: {
    id: string;
    name: string;
    photoUrl?: string | null;
    primaryPosition: PlayerPosition;
    secondaryPosition?: PlayerPosition | null;
    nationality?: string | null;
    nationalityCode?: string | null;
    age?: number | null;
    activeYears?: string | null;
    careerStatus?: string;
    previousClubs?: any;
    bio?: string | null;
    basePrice: number;
  }
): ScoutingPlayerDto {
  return {
    id: player.id,
    name: player.name,
    displayName: player.name,
    fullName: player.name,
    photoUrl: player.photoUrl ?? null,
    imageUrl: player.photoUrl ?? null,
    primaryPosition: player.primaryPosition,
    bestFit: player.primaryPosition,
    secondaryPosition: player.secondaryPosition ?? null,
    secondaryPositions: player.secondaryPosition ? [player.secondaryPosition] : [],
    nationality: player.nationality ?? null,
    nationalityCode: player.nationalityCode ?? null,
    age: player.age ?? null,
    activeYears: player.activeYears ?? null,
    careerStatus: player.careerStatus ?? 'ACTIVE',
    previousClubs: player.previousClubs ?? [],
    bio: player.bio ?? null,
    shortBio: player.bio ?? null,
    basePrice: player.basePrice,
  };
}
