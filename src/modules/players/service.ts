import { readFileSync } from 'fs';
import path from 'path';
import { prisma } from '@/lib/prisma';
import { PLAYER_PHOTOS } from './data/player-photos';
import { PlayerFilter, PlayerInput, GROUP_TO_POSITIONS } from './types';
import { CATALOG_CSV_PATH, parseCatalogCsv } from './csv-catalog';
import { catalogData } from './catalog-data';
import { toScoutingPlayerDto } from './scouting-dto';
import { playerPriceTier } from './rating-pricing';
import { loadNationalityCodes, nationalityKey } from './nationality-codes';

/** The player catalog from prisma/data/players.csv; throws if any row is wrong. */
export function loadPlayerCatalog(file = path.join(process.cwd(), CATALOG_CSV_PATH)): PlayerInput[] {
  const { players, errors } = parseCatalogCsv(readFileSync(file, 'utf8'));
  if (errors.length > 0) {
    const shown = errors.slice(0, 5).map((e) => `row ${e.row}${e.name ? ` (${e.name})` : ''}: ${e.errors.join('; ')}`);
    throw new Error(`${file}: ${errors.length} bad row(s)\n${shown.join('\n')}`);
  }
  return players;
}

/**
 * Loads the player catalog (prisma/data/players.csv unless a catalog is given), matching players
 * by id: new players are created, players whose data differs from the file are updated, and
 * unchanged rows are not written, so running it again is cheap and only brings the table in line
 * with the file. Players that are not in the catalog are left alone. Each player's flag code is
 * merged in by name from prisma/data/nationality.csv.
 */
export async function seedPlayersDatabase(customCatalog?: PlayerInput[]): Promise<{ count: number }> {
  const catalog = customCatalog || loadPlayerCatalog();
  const flagCodes = loadNationalityCodes();
  const rows = catalog.map((p) => {
    const id = p.id || `player_${p.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    const fields = {
      name: p.name,
      photoUrl: p.photoUrl || PLAYER_PHOTOS[id] || null,
      primaryPosition: p.primaryPosition,
      secondaryPosition: p.secondaryPosition || null,
      nationality: p.nationality ?? null,
      nationalityCode: flagCodes.get(nationalityKey(p.name))?.code ?? null,
      age: p.age ?? null,
      activeYears: p.activeYears || null,
      careerStatus: p.careerStatus || 'ACTIVE',
      previousClubs: p.previousClubs || [],
      bio: p.bio || null,
      basePrice: p.basePrice ?? playerPriceTier(p.overallRating).basePrice,
      overallRating: p.overallRating,
      performanceCategory: p.performanceCategory,
      ...catalogData(p),
    };
    return { id, fields };
  });

  const existing = new Map(
    (await prisma.player.findMany({ where: { id: { in: rows.map((r) => r.id) } } })).map((e) => [e.id, e])
  );
  const fresh = rows.filter((r) => !existing.has(r.id));
  if (fresh.length > 0) {
    await prisma.player.createMany({ data: fresh.map((r) => ({ id: r.id, ...r.fields })), skipDuplicates: true });
  }
  for (const { id, fields } of rows) {
    const current = existing.get(id) as Record<string, unknown> | undefined;
    if (!current) continue;
    const changed = Object.entries(fields).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value));
    if (changed) await prisma.player.update({ where: { id }, data: fields });
  }

  return { count: rows.length };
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
  // The search and the position each match any of several fields, and a player must match both:
  // each is its own OR inside an AND (a shared OR let the position replace the search).
  const all: any[] = [];

  if (filter.search) {
    all.push({
      OR: [
        { name: { contains: filter.search, mode: 'insensitive' } },
        { nationality: { contains: filter.search, mode: 'insensitive' } },
        { bio: { contains: filter.search, mode: 'insensitive' } },
      ],
    });
  }

  if (filter.position) {
    all.push({
      OR: [
        { primaryPosition: filter.position },
        { secondaryPosition: filter.position },
      ],
    });
  } else if (filter.positionGroup) {
    const positions = GROUP_TO_POSITIONS[filter.positionGroup];
    all.push({
      OR: [
        { primaryPosition: { in: positions } },
        { secondaryPosition: { in: positions } },
      ],
    });
  }
  if (all.length > 0) where.AND = all;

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
