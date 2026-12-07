import { prisma } from '@/lib/prisma';
import { INITIAL_PLAYER_CATALOG } from './data/players-catalog';
import { PLAYER_PHOTOS } from './data/player-photos';
import { PlayerFilter, PlayerInput, POSITION_TO_GROUP, GROUP_TO_POSITIONS } from './types';
import { calculateBasePrice } from './rating-pricing';
import { PlayerPosition, PlayerCategory, CareerStatus } from '@prisma/client';
import { toScoutingPlayerDto } from './scouting-dto';

/**
 * Seeds or updates the global player catalog safely via upsert.
 * Ensures existing records are never wiped and custom players can be added without code rewrites.
 */
export async function seedPlayersDatabase(customCatalog?: PlayerInput[]): Promise<{ count: number }> {
  const catalog = customCatalog || INITIAL_PLAYER_CATALOG;
  let count = 0;

  for (const p of catalog) {
    const basePrice = p.basePrice ?? calculateBasePrice(p.overallRating, p.performanceCategory);
    const id = p.id || `player_${p.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    const photoUrl = p.photoUrl || PLAYER_PHOTOS[id] || null;

    await prisma.player.upsert({
      where: { id },
      update: {
        name: p.name,
        photoUrl,
        primaryPosition: p.primaryPosition,
        secondaryPosition: p.secondaryPosition || null,
        nationality: p.nationality,
        age: p.age,
        activeYears: p.activeYears || null,
        careerStatus: p.careerStatus || 'ACTIVE',
        previousClubs: p.previousClubs || [],
        bio: p.bio || null,
        basePrice,
        overallRating: p.overallRating,
        performanceCategory: p.performanceCategory,
        pace: p.pace,
        shooting: p.shooting,
        passing: p.passing,
        dribbling: p.dribbling,
        defending: p.defending,
        physical: p.physical,
        goalkeeperRating: p.goalkeeperRating ?? (p.primaryPosition === 'GK' ? p.overallRating : 10),
      },
      create: {
        id,
        name: p.name,
        photoUrl,
        primaryPosition: p.primaryPosition,
        secondaryPosition: p.secondaryPosition || null,
        nationality: p.nationality,
        age: p.age,
        activeYears: p.activeYears || null,
        careerStatus: p.careerStatus || 'ACTIVE',
        previousClubs: p.previousClubs || [],
        bio: p.bio || null,
        basePrice,
        overallRating: p.overallRating,
        performanceCategory: p.performanceCategory,
        pace: p.pace,
        shooting: p.shooting,
        passing: p.passing,
        dribbling: p.dribbling,
        defending: p.defending,
        physical: p.physical,
        goalkeeperRating: p.goalkeeperRating ?? (p.primaryPosition === 'GK' ? p.overallRating : 10),
      },
    });
    count++;
  }

  return { count };
}

/** Maximum number of players returned by one catalog page. */
export const MAX_PLAYER_PAGE_SIZE = 100;
const DEFAULT_PLAYER_PAGE_SIZE = 50;

function normalizePageSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit) || limit < 1) return DEFAULT_PLAYER_PAGE_SIZE;
  return Math.min(Math.floor(limit), MAX_PLAYER_PAGE_SIZE);
}

export async function getPlayers(filter: PlayerFilter = {}) {
  const where: any = {};

  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search, mode: 'insensitive' } },
      { nationality: { contains: filter.search, mode: 'insensitive' } },
      { bio: { contains: filter.search, mode: 'insensitive' } },
    ];
  }

  if (filter.position) {
    where.OR = [
      { primaryPosition: filter.position },
      { secondaryPosition: filter.position },
    ];
  } else if (filter.positionGroup) {
    const positions = GROUP_TO_POSITIONS[filter.positionGroup];
    where.OR = [
      { primaryPosition: { in: positions } },
      { secondaryPosition: { in: positions } },
    ];
  }

  if (filter.category) {
    where.performanceCategory = filter.category;
  }

  if (filter.nationality) {
    where.nationality = { equals: filter.nationality, mode: 'insensitive' };
  }

  if (filter.careerStatus) {
    where.careerStatus = filter.careerStatus;
  }

  // Hidden ratings must not be queryable: no rating filters, and a rating-neutral
  // order (name, then id) so result order cannot reveal relative ratings.
  const limit = normalizePageSize(filter.limit);
  const offset = Number.isInteger(filter.offset) && (filter.offset as number) > 0 ? (filter.offset as number) : 0;

  const [players, total] = await Promise.all([
    prisma.player.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: limit,
      skip: offset,
    }),
    prisma.player.count({ where }),
  ]);

  return {
    players: players.map(toScoutingPlayerDto),
    total,
    limit,
    offset,
  };
}

export async function getPlayerById(id: string) {
  const player = await prisma.player.findUnique({
    where: { id },
  });

  if (!player) {
    throw new Error('Player not found');
  }

  return toScoutingPlayerDto(player);
}
