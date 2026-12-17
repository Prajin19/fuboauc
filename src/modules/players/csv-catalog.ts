import { PlayerPosition } from '@prisma/client';
import { POSITIONS, POSITION_RATING_FIELD, bestPosition, secondPosition } from './positions';
import { playerPriceTier } from './rating-pricing';
import type { PlayerCatalogFields, PlayerInput } from './types';

/**
 * The player catalog's CSV format (prisma/data/players.csv): one row per player, a "Player Name"
 * column, 26 stats, 8 set-piece/role columns, his Best Fit and his rating at each of the 13
 * positions (40: cannot play there). His overall is his best position rating; his price tier
 * and catalog price come from it (rating-pricing.ts). Used by the seed and the admin import.
 */

export const CATALOG_CSV_PATH = 'prisma/data/players.csv';

export const NAME_COLUMN = 'Player Name';
export const BEST_FIT_COLUMN = 'Best Fit';

/** Every numeric column, by its CSV header. */
export const CSV_NUMBER_COLUMNS: Readonly<Record<string, keyof PlayerCatalogFields>> = {
  'Offensive Awareness': 'offensiveAwareness',
  'Ball Control': 'ballControl',
  Dribbling: 'dribbling',
  'Tight Possession': 'tightPossession',
  'Low Pass': 'lowPass',
  'Lofted Pass': 'loftedPass',
  Finishing: 'finishing',
  Heading: 'heading',
  'Place Kicking': 'placeKicking',
  Curl: 'curl',
  'Defensive Awareness': 'defensiveAwareness',
  Tackling: 'tackling',
  Aggression: 'aggression',
  'Defensive Engagement': 'defensiveEngagement',
  'GK Awareness': 'gkAwareness',
  'GK Catching': 'gkCatching',
  'GK Parrying': 'gkParrying',
  'GK Reflexes': 'gkReflexes',
  'GK Reach': 'gkReach',
  Speed: 'speed',
  Acceleration: 'acceleration',
  'Kicking Power': 'kickingPower',
  Jumping: 'jumping',
  'Physical Contact': 'physicalContact',
  Balance: 'balance',
  Stamina: 'stamina',
  'Short FK Taker': 'shortFkTaker',
  'Long FK Taker': 'longFkTaker',
  Captain: 'captaincy',
  'FK Taker 2': 'fkTaker2',
  'Left CK Taker': 'leftCkTaker',
  'Right CK Taker': 'rightCkTaker',
  'PK Taker': 'pkTaker',
  'Players to Join Attack': 'joinsAttack',
  LWF: 'ratingLWF',
  LMF: 'ratingLMF',
  LB: 'ratingLB',
  CF: 'ratingCF',
  SS: 'ratingSS',
  AMF: 'ratingAMF',
  CMF: 'ratingCMF',
  DMF: 'ratingDMF',
  CB: 'ratingCB',
  GK: 'ratingGK',
  RWF: 'ratingRWF',
  RMF: 'ratingRMF',
  RB: 'ratingRB',
};

/** Every column a catalog CSV must have. */
export const CATALOG_COLUMNS: readonly string[] = [NAME_COLUMN, ...Object.keys(CSV_NUMBER_COLUMNS), BEST_FIT_COLUMN];

const MAX_CELL = 150;

/** The id a catalog player gets: `player_` and his name in lower case, other characters as `_`. */
export function catalogPlayerId(name: string): string {
  const ascii = name.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return `player_${ascii.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
}

/** Splits CSV text into rows of cells (quoted cells may hold commas, quotes as "" and line breaks). */
export function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** CSV text as records keyed by the header row's (trimmed) column names. */
export function csvRecords(text: string): Record<string, string>[] {
  const [header, ...rows] = splitCsv(text);
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return rows.map((cells) => Object.fromEntries(keys.map((k, i) => [k, (cells[i] ?? '').trim()])));
}

/** The catalog columns a header row lacks. */
export function missingCatalogColumns(columns: readonly string[]): string[] {
  const have = new Set(columns.map((c) => c.trim()));
  return CATALOG_COLUMNS.filter((c) => !have.has(c));
}

/**
 * One catalog row as a player (id from his name unless the row has an `id` column), or what is
 * wrong with it. Overall = his best position rating; his Best Fit must be where he has it.
 */
export function catalogRowToPlayer(record: Record<string, unknown>): { data?: PlayerInput; errors: string[] } {
  const errors: string[] = [];
  const cell = (key: string) => (record[key] === undefined || record[key] === null ? '' : String(record[key]).trim());

  const name = cell(NAME_COLUMN);
  if (!name) errors.push('Player Name is required');
  else if (name.length > 100) errors.push('Player Name cannot exceed 100 characters');

  const rawId = cell('id');
  if (rawId && !/^[a-zA-Z0-9_-]{1,64}$/.test(rawId)) {
    errors.push('id must be 1-64 letters, digits, underscores or hyphens');
  }

  const numbers: Partial<PlayerCatalogFields> = {};
  for (const [column, field] of Object.entries(CSV_NUMBER_COLUMNS)) {
    const text = cell(column);
    const value = Number(text);
    if (text === '' || !Number.isInteger(value) || value < 0 || value > MAX_CELL) {
      errors.push(`${column} must be a whole number from 0 to ${MAX_CELL} (got '${text}')`);
    } else {
      numbers[field] = value;
    }
  }

  const bestFit = cell(BEST_FIT_COLUMN).toUpperCase() as PlayerPosition;
  if (!POSITIONS.includes(bestFit)) {
    errors.push(`Best Fit must be one of ${POSITIONS.join(', ')} (got '${cell(BEST_FIT_COLUMN)}')`);
  }
  if (errors.length > 0) return { errors };

  const fields = numbers as PlayerCatalogFields;
  const ratings = Object.fromEntries(POSITIONS.map((p) => [p, fields[POSITION_RATING_FIELD[p]]])) as Record<PlayerPosition, number>;
  const best = bestPosition(ratings);
  if (ratings[bestFit] !== best.rating) {
    return { errors: [`Best Fit ${bestFit} is rated ${ratings[bestFit]}, below his best position rating ${best.rating} (${best.position})`] };
  }

  const tier = playerPriceTier(best.rating);
  return {
    errors: [],
    data: {
      id: rawId || catalogPlayerId(name),
      name,
      primaryPosition: bestFit,
      secondaryPosition: secondPosition(ratings, bestFit),
      overallRating: best.rating,
      performanceCategory: tier.category,
      basePrice: tier.basePrice,
      ...fields,
    },
  };
}

export interface CatalogParseResult {
  players: PlayerInput[];
  errors: Array<{ row: number; name?: string; errors: string[] }>;
}

/** A whole catalog CSV: its players and the rows that were wrong (row 1 is the first player). */
export function parseCatalogCsv(text: string): CatalogParseResult {
  const [header] = splitCsv(text);
  const missing = missingCatalogColumns(header ?? []);
  if (missing.length > 0) {
    return { players: [], errors: [{ row: 0, errors: [`Missing columns: ${missing.join(', ')}`] }] };
  }
  const result: CatalogParseResult = { players: [], errors: [] };
  const seen = new Map<string, number>();
  csvRecords(text).forEach((record, idx) => {
    const row = idx + 1;
    const { data, errors } = catalogRowToPlayer(record);
    if (!data) {
      result.errors.push({ row, name: record[NAME_COLUMN] || undefined, errors });
      return;
    }
    const first = seen.get(data.id!);
    if (first !== undefined) {
      result.errors.push({ row, name: data.name, errors: [`Duplicate of row ${first} (${data.id})`] });
      return;
    }
    seen.set(data.id!, row);
    result.players.push(data);
  });
  return result;
}
