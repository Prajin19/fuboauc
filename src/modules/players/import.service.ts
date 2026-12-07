import { prisma } from '@/lib/prisma';
import { PlayerPosition, PlayerCategory, CareerStatus } from '@prisma/client';
import { calculateBasePrice, deriveCategoryFromRating } from './rating-pricing';
import {
  PlayerInput,
  PlayerImportRowError,
  PlayerImportValidationReport,
  PlayerImportResult,
} from './types';

export const VALID_POSITIONS: readonly PlayerPosition[] = [
  'GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST',
] as const;

export const VALID_CATEGORIES: readonly PlayerCategory[] = [
  'LEGEND', 'STAR', 'ESTABLISHED', 'EMERGING', 'AVERAGE', 'LOWER',
] as const;

export const VALID_CAREER_STATUSES: readonly CareerStatus[] = [
  'ACTIVE', 'RETIRED',
] as const;

export const MAX_IMPORT_ROWS = 2000;
export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

/**
 * Standardizes raw column header names to internal field keys.
 */
function normalizeHeader(header: string): string {
  const cleaned = header.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const aliasMap: Record<string, string> = {
    id: 'id',
    playerid: 'id',
    name: 'name',
    playername: 'name',
    fullname: 'name',
    position: 'primaryPosition',
    primaryposition: 'primaryPosition',
    pos: 'primaryPosition',
    secondaryposition: 'secondaryPosition',
    secposition: 'secondaryPosition',
    secpos: 'secondaryPosition',
    nationality: 'nationality',
    nation: 'nationality',
    country: 'nationality',
    age: 'age',
    activeyears: 'activeYears',
    careerstatus: 'careerStatus',
    status: 'careerStatus',
    previousclubs: 'previousClubs',
    clubs: 'previousClubs',
    bio: 'bio',
    photourl: 'photoUrl',
    imageurl: 'photoUrl',
    baseprice: 'basePrice',
    price: 'basePrice',
    overallrating: 'overallRating',
    overall: 'overallRating',
    rating: 'overallRating',
    ovr: 'overallRating',
    performancecategory: 'performanceCategory',
    category: 'performanceCategory',
    tier: 'performanceCategory',
    pace: 'pace',
    pac: 'pace',
    shooting: 'shooting',
    sho: 'shooting',
    passing: 'passing',
    pas: 'passing',
    dribbling: 'dribbling',
    dri: 'dribbling',
    defending: 'defending',
    def: 'defending',
    physical: 'physical',
    phy: 'physical',
    goalkeeperrating: 'goalkeeperRating',
    gkrating: 'goalkeeperRating',
  };
  return aliasMap[cleaned] || cleaned;
}

/**
 * Parses CSV raw text into an array of key-value objects.
 * Handles quoted fields with embedded commas and escaped quotes ("").
 */
export function parseCsvContent(rawCsv: string): Array<Record<string, any>> {
  if (!rawCsv || typeof rawCsv !== 'string') {
    throw new Error('CSV content must be a non-empty string');
  }

  // Strip Byte Order Mark (BOM) if present
  const content = rawCsv.replace(/^\uFEFF/, '').trim();
  if (!content) {
    return [];
  }

  const lines: string[] = [];
  let currentLine = '';
  let insideQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    const nextChar = content[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentLine += '"';
        i++; // skip escaped quote
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++; // skip \n in CRLF
      }
      if (currentLine.trim()) {
        lines.push(currentLine);
      }
      currentLine = '';
    } else {
      currentLine += char;
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine);
  }

  if (lines.length < 2) {
    throw new Error('CSV must contain a header row and at least one data row');
  }

  // Parse header
  const rawHeaders = splitCsvRow(lines[0]);
  const headers = rawHeaders.map(normalizeHeader);

  const rows: Array<Record<string, any>> = [];

  for (let r = 1; r < lines.length; r++) {
    const rawValues = splitCsvRow(lines[r]);
    // Skip empty lines
    if (rawValues.length === 0 || (rawValues.length === 1 && !rawValues[0].trim())) {
      continue;
    }

    const rowObj: Record<string, any> = {};
    headers.forEach((hdr, idx) => {
      rowObj[hdr] = rawValues[idx] !== undefined ? rawValues[idx].trim() : '';
    });
    rows.push(rowObj);
  }

  return rows;
}

/**
 * Splits a single CSV row into cell strings respecting quotes.
 */
function splitCsvRow(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);
  return result;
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
      normalized[normalizeHeader(key)] = val;
    }
    return normalized;
  });
}

/**
 * Validates a single player row.
 * Returns { valid: boolean, errors: string[], data?: PlayerInput }
 */
export function validatePlayerRow(
  rawInput: Record<string, any>,
  rowNumber: number
): { valid: boolean; errors: string[]; data?: PlayerInput } {
  const errors: string[] = [];

  // Normalize row keys so both 'position' and 'primaryPosition' are recognized
  const raw: Record<string, any> = {};
  if (rawInput && typeof rawInput === 'object') {
    for (const [key, val] of Object.entries(rawInput)) {
      raw[normalizeHeader(key)] = val;
    }
  }

  // 1. Player ID
  const rawId = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  if (!rawId) {
    errors.push('Player ID is required');
  } else if (!/^[a-zA-Z0-9_-]+$/.test(rawId)) {
    errors.push('Player ID must contain only alphanumeric characters, underscores, or hyphens');
  } else if (rawId.length > 64) {
    errors.push('Player ID cannot exceed 64 characters');
  }

  // 2. Name
  const rawName = raw.name !== undefined && raw.name !== null ? String(raw.name).trim() : '';
  if (!rawName) {
    errors.push('Player name is required');
  } else if (rawName.length < 2 || rawName.length > 100) {
    errors.push('Player name must be between 2 and 100 characters');
  }

  // 3. Position
  const rawPos = raw.primaryPosition !== undefined && raw.primaryPosition !== null
    ? String(raw.primaryPosition).trim().toUpperCase()
    : '';
  if (!rawPos) {
    errors.push('Primary position is required');
  } else if (!VALID_POSITIONS.includes(rawPos as PlayerPosition)) {
    errors.push(`Position '${rawPos}' is invalid. Supported: ${VALID_POSITIONS.join(', ')}`);
  }

  // Secondary Position (optional)
  let secondaryPosition: PlayerPosition | null = null;
  if (raw.secondaryPosition) {
    const rawSec = String(raw.secondaryPosition).trim().toUpperCase();
    if (VALID_POSITIONS.includes(rawSec as PlayerPosition)) {
      secondaryPosition = rawSec as PlayerPosition;
    } else {
      errors.push(`Secondary position '${rawSec}' is invalid. Supported: ${VALID_POSITIONS.join(', ')}`);
    }
  }

  // 4. Nationality
  const rawNation = raw.nationality !== undefined && raw.nationality !== null ? String(raw.nationality).trim() : '';
  if (!rawNation) {
    errors.push('Nationality is required');
  }

  // 5. Age
  const rawAge = Number(raw.age);
  if (raw.age === undefined || raw.age === null || raw.age === '' || isNaN(rawAge)) {
    errors.push('Age must be a valid number');
  } else if (!Number.isInteger(rawAge) || rawAge < 15 || rawAge > 60) {
    errors.push('Age must be an integer between 15 and 60');
  }

  // 6. Overall Rating
  const rawOverall = Number(raw.overallRating);
  if (raw.overallRating === undefined || raw.overallRating === null || raw.overallRating === '' || isNaN(rawOverall)) {
    errors.push('Overall rating must be a valid number');
  } else if (!Number.isInteger(rawOverall) || rawOverall < 40 || rawOverall > 99) {
    errors.push('Overall rating must be an integer between 40 and 99');
  }

  // 7. Numerical Attributes (Pace, Shooting, Passing, Dribbling, Defending, Physical)
  const attributeKeys = ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical'] as const;
  const attributeValues: Record<string, number> = {};

  for (const attr of attributeKeys) {
    const val = Number(raw[attr]);
    if (raw[attr] === undefined || raw[attr] === null || raw[attr] === '' || isNaN(val)) {
      errors.push(`${attr.charAt(0).toUpperCase() + attr.slice(1)} must be a valid number`);
    } else if (!Number.isInteger(val) || val < 1 || val > 99) {
      errors.push(`${attr.charAt(0).toUpperCase() + attr.slice(1)} must be an integer between 1 and 99`);
    } else {
      attributeValues[attr] = val;
    }
  }

  // 8. Goalkeeper Rating
  let goalkeeperRating = 10;
  if (raw.goalkeeperRating !== undefined && raw.goalkeeperRating !== null && raw.goalkeeperRating !== '') {
    const gkVal = Number(raw.goalkeeperRating);
    if (isNaN(gkVal) || !Number.isInteger(gkVal) || gkVal < 1 || gkVal > 99) {
      errors.push('Goalkeeper rating must be an integer between 1 and 99');
    } else {
      goalkeeperRating = gkVal;
    }
  } else if (rawPos === 'GK' && !isNaN(rawOverall)) {
    goalkeeperRating = rawOverall;
  }

  // 9. Performance Category
  let performanceCategory: PlayerCategory = 'ESTABLISHED';
  if (raw.performanceCategory) {
    const rawCat = String(raw.performanceCategory).trim().toUpperCase();
    if (VALID_CATEGORIES.includes(rawCat as PlayerCategory)) {
      performanceCategory = rawCat as PlayerCategory;
    } else {
      errors.push(`Performance category '${rawCat}' is invalid. Supported: ${VALID_CATEGORIES.join(', ')}`);
    }
  } else if (!isNaN(rawOverall)) {
    performanceCategory = deriveCategoryFromRating(rawOverall);
  }

  // 10. Base Price
  let basePrice = 1.0;
  if (raw.basePrice !== undefined && raw.basePrice !== null && raw.basePrice !== '') {
    const bpVal = Number(raw.basePrice);
    if (isNaN(bpVal) || bpVal <= 0 || bpVal > 500) {
      errors.push('Base price must be a positive number greater than 0');
    } else {
      basePrice = Math.round(bpVal * 2) / 2; // round to nearest 0.5M
    }
  } else if (!isNaN(rawOverall)) {
    basePrice = calculateBasePrice(rawOverall, performanceCategory);
  }

  // 11. Career Status
  let careerStatus: CareerStatus = 'ACTIVE';
  if (raw.careerStatus) {
    const rawCs = String(raw.careerStatus).trim().toUpperCase();
    if (VALID_CAREER_STATUSES.includes(rawCs as CareerStatus)) {
      careerStatus = rawCs as CareerStatus;
    } else {
      errors.push(`Career status '${rawCs}' is invalid. Supported: ACTIVE, RETIRED`);
    }
  }

  // 12. Previous Clubs
  let previousClubs: string[] = [];
  if (Array.isArray(raw.previousClubs)) {
    previousClubs = raw.previousClubs.map(String).map((c) => c.trim()).filter(Boolean);
  } else if (typeof raw.previousClubs === 'string' && raw.previousClubs.trim()) {
    try {
      const parsedClubs = JSON.parse(raw.previousClubs);
      if (Array.isArray(parsedClubs)) {
        previousClubs = parsedClubs.map(String).map((c) => c.trim()).filter(Boolean);
      } else {
        previousClubs = raw.previousClubs.split(',').map((c) => c.trim()).filter(Boolean);
      }
    } catch {
      previousClubs = raw.previousClubs.split(',').map((c) => c.trim()).filter(Boolean);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const data: PlayerInput = {
    id: rawId,
    name: rawName,
    primaryPosition: rawPos as PlayerPosition,
    secondaryPosition,
    nationality: rawNation,
    age: rawAge,
    activeYears: raw.activeYears ? String(raw.activeYears).trim() : null,
    careerStatus,
    previousClubs,
    bio: raw.bio ? String(raw.bio).trim() : null,
    photoUrl: raw.photoUrl ? String(raw.photoUrl).trim() : null,
    overallRating: rawOverall,
    performanceCategory,
    pace: attributeValues.pace,
    shooting: attributeValues.shooting,
    passing: attributeValues.passing,
    dribbling: attributeValues.dribbling,
    defending: attributeValues.defending,
    physical: attributeValues.physical,
    goalkeeperRating,
    basePrice,
  };

  return { valid: true, errors: [], data };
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
        name: raw.name ? String(raw.name).trim() : undefined,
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
      const created = await tx.player.create({
        data: {
          id: p.id!,
          name: p.name,
          photoUrl: p.photoUrl || null,
          primaryPosition: p.primaryPosition,
          secondaryPosition: p.secondaryPosition || null,
          nationality: p.nationality,
          age: p.age,
          activeYears: p.activeYears || null,
          careerStatus: p.careerStatus || 'ACTIVE',
          previousClubs: p.previousClubs || [],
          bio: p.bio || null,
          basePrice: p.basePrice ?? 1.0,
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
        select: {
          id: true,
          name: true,
          primaryPosition: true,
          nationality: true,
          age: true,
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
