import { prisma } from '@/lib/prisma';
import { CATALOG_COLUMNS, NAME_COLUMN, catalogRowToPlayer, csvRecords, missingCatalogColumns, splitCsv } from './csv-catalog';
import { catalogData } from './catalog-data';
import {
  PlayerInput,
  PlayerImportRowError,
  PlayerImportValidationReport,
  PlayerImportResult,
} from './types';

/**
 * Admin import of new players, in the player catalog's CSV format (prisma/data/players.csv:
 * "Player Name", the stats, set-piece columns, "Best Fit" and the 13 position ratings) or as
 * JSON objects with the same keys. An optional `id` column sets the player id (default: from
 * his name, as the seed does). Existing players are skipped, never overwritten.
 */

export const MAX_IMPORT_ROWS = 2000;
export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export { CATALOG_COLUMNS };

/**
 * Parses CSV text into one record per row, keyed by the header's column names.
 * Handles quoted fields with embedded commas and escaped quotes ("").
 */
export function parseCsvContent(rawCsv: string): Array<Record<string, any>> {
  if (!rawCsv || typeof rawCsv !== 'string') {
    throw new Error('CSV content must be a non-empty string');
  }
  const [headerRow] = splitCsv(rawCsv);
  if (!headerRow) return [];
  const missing = missingCatalogColumns(headerRow);
  if (missing.length > 0) {
    throw new Error(`CSV is missing columns: ${missing.join(', ')}`);
  }
  return csvRecords(rawCsv);
}

/**
 * Normalizes input JSON into array of key-value objects.
 */
export function parseJsonContent(input: string | any[]): Array<Record<string, any>> {
  let parsed: any;
  if (typeof input === 'string') {
    const trimmed = input.replace(/^\uFEFF/, '').trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch (e: any) {
      throw new Error(`Invalid JSON format: ${e.message}`);
    }
  } else {
    parsed = input;
  }

  let rows: any[] = [];
  if (Array.isArray(parsed)) {
    rows = parsed;
  } else if (parsed && Array.isArray(parsed.players)) {
    rows = parsed.players;
  } else if (parsed && typeof parsed === 'object') {
    rows = [parsed];
  } else {
    throw new Error('JSON content must be an array of player objects');
  }

  return rows.map((rawRow) => {
    if (!rawRow || typeof rawRow !== 'object') return {};
    const normalized: Record<string, any> = {};
    for (const [key, val] of Object.entries(rawRow)) {
      normalized[key.trim()] = val;
    }
    return normalized;
  });
}

/**
 * Validates a single player row (a CSV record or JSON object with the catalog's keys).
 * Returns { valid: boolean, errors: string[], data?: PlayerInput }
 */
export function validatePlayerRow(
  rawInput: Record<string, any>,
  _rowNumber: number
): { valid: boolean; errors: string[]; data?: PlayerInput } {
  if (!rawInput || typeof rawInput !== 'object') {
    return { valid: false, errors: ['Row must be an object with the catalog columns'] };
  }
  const { data, errors } = catalogRowToPlayer(rawInput);
  return data ? { valid: true, errors: [], data } : { valid: false, errors };
}

/**
 * Validates a full batch of raw player rows against business rules and the existing database.
 * Does NOT perform any writes.
 */
export async function validatePlayerImport(
  rawRows: Array<Record<string, any>>,
  prismaClient: any = prisma
): Promise<PlayerImportValidationReport> {
  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw new Error(`Import exceeds maximum allowed batch size of ${MAX_IMPORT_ROWS} rows (received ${rawRows.length})`);
  }

  const seenFileIds = new Map<string, number>();
  const duplicateIdsSet = new Set<string>();
  const rowErrors: PlayerImportRowError[] = [];
  const candidatePlayers: Array<{ rowNumber: number; player: PlayerInput }> = [];

  // 1. Syntactic & business rule validation per row + Intra-file duplicate detection
  for (let idx = 0; idx < rawRows.length; idx++) {
    const rowNum = idx + 1;
    const raw = rawRows[idx];
    const { valid, errors, data } = validatePlayerRow(raw, rowNum);

    if (!valid || !data) {
      rowErrors.push({
        rowNumber: rowNum,
        id: raw.id ? String(raw.id).trim() : undefined,
        name: raw[NAME_COLUMN] ? String(raw[NAME_COLUMN]).trim() : undefined,
        errors,
        rawData: raw,
      });
      continue;
    }

    const playerId = data.id!;
    if (seenFileIds.has(playerId)) {
      duplicateIdsSet.add(playerId);
      rowErrors.push({
        rowNumber: rowNum,
        id: playerId,
        name: data.name,
        errors: [`Duplicate player ID '${playerId}' within the same import file (already defined on row ${seenFileIds.get(playerId)})`],
        rawData: raw,
      });
      continue;
    }

    seenFileIds.set(playerId, rowNum);
    candidatePlayers.push({ rowNumber: rowNum, player: data });
  }

  // 2. Query database for existing player IDs among the candidates
  const candidateIds = candidatePlayers.map((c) => c.player.id!);
  let existingInDbIds = new Set<string>();

  if (candidateIds.length > 0) {
    const existingRecords = await prismaClient.player.findMany({
      where: { id: { in: candidateIds } },
      select: { id: true },
    });
    existingInDbIds = new Set(existingRecords.map((r: { id: string }) => r.id));
  }

  // 3. Separate new players from existing skipped players
  const validPlayers: PlayerInput[] = [];
  const existingSkippedIds: string[] = [];

  for (const item of candidatePlayers) {
    if (existingInDbIds.has(item.player.id!)) {
      existingSkippedIds.push(item.player.id!);
    } else {
      validPlayers.push(item.player);
    }
  }

  const totalRows = rawRows.length;
  const duplicateRows = duplicateIdsSet.size;
  const invalidRows = rowErrors.length;
  const existingSkipped = existingSkippedIds.length;
  const newPlayers = validPlayers.length;
  const validRows = totalRows - invalidRows;

  return {
    totalRows,
    validRows,
    invalidRows,
    duplicateRows,
    existingSkipped,
    newPlayers,
    errors: rowErrors,
    validPlayers,
    existingIds: existingSkippedIds,
    duplicateIds: Array.from(duplicateIdsSet),
  };
}

/**
 * Validates and atomically commits new players into PostgreSQL inside a Prisma transaction.
 * Skips existing players; never overwrites or deletes existing catalog entries.
 */
export async function executePlayerImport(
  rawRows: Array<Record<string, any>>,
  prismaClient: any = prisma
): Promise<PlayerImportResult> {
  const report = await validatePlayerImport(rawRows, prismaClient);

  if (report.validPlayers.length === 0) {
    return {
      success: true,
      report,
      insertedCount: 0,
      insertedPlayers: [],
    };
  }

  // Execute atomic transactional insertion
  const inserted = await prismaClient.$transaction(async (tx: any) => {
    const results = [];
    for (const p of report.validPlayers) {
      const columns = catalogData(p);
      const created = await tx.player.create({
        data: {
          id: p.id!,
          name: p.name,
          primaryPosition: p.primaryPosition,
          secondaryPosition: p.secondaryPosition || null,
          basePrice: p.basePrice ?? 1.0,
          overallRating: p.overallRating,
          performanceCategory: p.performanceCategory,
          ...columns,
        },
        select: {
          id: true,
          name: true,
          primaryPosition: true,
          overallRating: true,
          basePrice: true,
        },
      });
      results.push(created);
    }
    return results;
  });

  return {
    success: true,
    report,
    insertedCount: inserted.length,
    insertedPlayers: inserted,
  };
}
