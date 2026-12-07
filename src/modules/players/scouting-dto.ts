import { PlayerPosition } from '@prisma/client';

/**
 * Public Scouting Player DTO
 * Exposes only safe, public football biographical and scouting information.
 * Strictly excludes overallRating, performanceCategory, and internal simulation attributes.
 */
export interface ScoutingPlayerDto {
  id: string;
  name: string;
  displayName: string;
  fullName: string;
  photoUrl: string | null;
  imageUrl: string | null;
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  secondaryPositions: PlayerPosition[];
  nationality: string;
  age: number;
  activeYears: string | null;
  careerStatus: string;
  previousClubs: any;
  bio: string | null;
  shortBio: string | null;
  basePrice: number;
}

/**
 * Maps an internal database Player record to a safe public ScoutingPlayerDto.
 * Strips overallRating, performanceCategory, and all numerical simulation attributes.
 */
export function toScoutingPlayerDto(player: {
  id: string;
  name: string;
  photoUrl?: string | null;
  primaryPosition: PlayerPosition;
  secondaryPosition?: PlayerPosition | null;
  nationality: string;
  age: number;
  activeYears?: string | null;
  careerStatus?: string;
  previousClubs?: any;
  bio?: string | null;
  basePrice: number;
  [key: string]: any;
}): ScoutingPlayerDto {
  return {
    id: player.id,
    name: player.name,
    displayName: player.name,
    fullName: player.name,
    photoUrl: player.photoUrl ?? null,
    imageUrl: player.photoUrl ?? null,
    primaryPosition: player.primaryPosition,
    secondaryPosition: player.secondaryPosition ?? null,
    secondaryPositions: player.secondaryPosition ? [player.secondaryPosition] : [],
    nationality: player.nationality,
    age: player.age,
    activeYears: player.activeYears ?? null,
    careerStatus: player.careerStatus ?? 'ACTIVE',
    previousClubs: player.previousClubs ?? [],
    bio: player.bio ?? null,
    shortBio: player.bio ?? null,
    basePrice: player.basePrice,
  };
}
