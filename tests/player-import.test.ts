import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import {
  parseCsvContent,
  parseJsonContent,
  validatePlayerImport,
  executePlayerImport,
} from '@/modules/players/import.service';
import { getPlayers, getPlayerById } from '@/modules/players/service';
import { registerUser } from '@/modules/auth/service';
import { generateSessionToken } from '@/lib/auth';
import { NextRequest } from 'next/server';
import { POST as importRouteHandler } from '@/app/api/players/import/route';
import { markTestFileExclusive, TEST_DB_FILE_LOCK_KEY } from './setup/db-file-lock-flag';
import { CSV_NUMBER_COLUMNS } from '@/modules/players/csv-catalog';
import { POSITIONS } from '@/modules/players/positions';

/**
 * A row in the catalog's CSV format for a made-up player: every stat 70, rated 40 (cannot
 * play) everywhere but at his Best Fit, where he has `overall`.
 */
function catalogRow(overrides: Record<string, unknown> = {}, bestFit = 'CF', overall = 100): Record<string, unknown> {
  const row: Record<string, unknown> = { 'Player Name': 'Test Import Player' };
  for (const column of Object.keys(CSV_NUMBER_COLUMNS)) row[column] = 70;
  for (const pos of POSITIONS) row[pos] = 40;
  row[bestFit] = overall;
  row['Best Fit'] = bestFit;
  return { ...row, ...overrides };
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  const header = Object.keys(rows[0]);
  return [header.join(','), ...rows.map((r) => header.map((h) => String(r[h] ?? '')).join(','))].join('\n');
}

// This file commits temporary `test_import_*` rows into the GLOBAL Player catalog, which
// every other test file samples when generating auction pools. Run it only while no
// other test file is running, so those rows can never be selected or deleted mid-use.
markTestFileExclusive();

describe('Fix 7: Player Database Import & Management', () => {
  let adminUser: any;
  let adminToken: string;
  let normalUser: any;
  let normalToken: string;

  const testPlayerIdsToCleanup: string[] = [
    'test_import_csv_01',
    'test_import_json_01',
    'test_import_json_02',
    'test_import_idempotent_01',
    'test_import_api_admin_01',
    'test_import_scouting_check_01',
    'test_import_validate_only',
    'player_test_import_derived_id',
  ];

  beforeAll(async () => {
    // 1. Setup Admin user in test DB
    const adminEmail = `admin_importer_${Date.now()}@test.com`;
    const adminRes = await registerUser({
      email: adminEmail,
      username: `admin_imp_${Date.now()}`,
      password: 'Password123!',
    });
    adminUser = await prisma.user.update({
      where: { id: adminRes.user.id },
      data: { role: 'ADMIN' },
    });
    adminToken = generateSessionToken({
      userId: adminUser.id,
      email: adminUser.email,
      username: adminUser.username,
      role: 'ADMIN',
    });
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    await prisma.session.create({
      data: {
        userId: adminUser.id,
        token: adminToken,
        expiresAt,
      },
    });

    // 2. Setup Normal user in test DB
    const normalEmail = `user_importer_${Date.now()}@test.com`;
    const normalRes = await registerUser({
      email: normalEmail,
      username: `user_imp_${Date.now()}`,
      password: 'Password123!',
    });
    normalUser = normalRes.user;
    normalToken = normalRes.token;

    // Clean up any potential leftover test IDs
    await prisma.player.deleteMany({
      where: { id: { in: testPlayerIdsToCleanup } },
    });
  });

  afterAll(async () => {
    // Clean up created test players in test DB
    await prisma.player.deleteMany({
      where: { id: { in: testPlayerIdsToCleanup } },
    });

    if (adminUser) {
      await prisma.session.deleteMany({ where: { userId: adminUser.id } });
      await prisma.user.delete({ where: { id: adminUser.id } }).catch(() => {});
    }
    if (normalUser) {
      await prisma.session.deleteMany({ where: { userId: normalUser.id } });
      await prisma.user.delete({ where: { id: normalUser.id } }).catch(() => {});
    }
  });

  // -------------------------------------------------------------------------
  // 1. Valid CSV import
  // -------------------------------------------------------------------------
  it('0. runs with exclusive database access (no other test file active)', async () => {
    const locks = await prisma.$queryRawUnsafe<Array<{ mode: string; granted: boolean }>>(
      `SELECT mode, granted FROM pg_locks
       WHERE locktype = 'advisory' AND classid = 0 AND objid = ${TEST_DB_FILE_LOCK_KEY} AND objsubid = 1`
    );
    const granted = locks.filter((l) => l.granted);
    expect(granted).toEqual([{ mode: 'ExclusiveLock', granted: true }]);
  });

  it('1. parses, validates and imports a catalog CSV row: overall, Best Fit, second position and price', async () => {
    const csvData = toCsv([
      catalogRow({ id: 'test_import_csv_01', 'Player Name': 'Test Import Gabriel Martin', LMF: 99, Finishing: 88 }, 'LWF', 101),
    ]);

    const parsed = parseCsvContent(csvData);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).toBe('test_import_csv_01');

    const report = await validatePlayerImport(parsed);
    expect(report.totalRows).toBe(1);
    expect(report.validRows).toBe(1);
    expect(report.invalidRows).toBe(0);
    expect(report.newPlayers).toBe(1);
    expect(report.existingSkipped).toBe(0);

    const result = await executePlayerImport(parsed);
    expect(result.success).toBe(true);
    expect(result.insertedCount).toBe(1);
    expect(result.insertedPlayers[0].id).toBe('test_import_csv_01');

    const dbRecord = await prisma.player.findUnique({ where: { id: 'test_import_csv_01' } });
    expect(dbRecord?.name).toBe('Test Import Gabriel Martin');
    expect(dbRecord?.primaryPosition).toBe('LWF');
    expect(dbRecord?.secondaryPosition).toBe('LMF'); // rated 99, within 3 of his 101
    expect(dbRecord?.overallRating).toBe(101);
    expect(dbRecord?.ratingLWF).toBe(101);
    expect(dbRecord?.ratingGK).toBe(40);
    expect(dbRecord?.finishing).toBe(88);
    expect(dbRecord?.performanceCategory).toBe('ESTABLISHED');
    expect(dbRecord?.basePrice).toBe(6.5); // the ESTABLISHED tier price
    expect(dbRecord?.nationality).toBeNull();
  });

  it('1b. refuses a CSV that lacks catalog columns', () => {
    expect(() => parseCsvContent('Player Name,Best Fit\nSomeone,CF')).toThrow(/missing columns/);
  });

  // -------------------------------------------------------------------------
  // 2. Valid JSON import
  // -------------------------------------------------------------------------
  it('2. parses, validates and imports JSON objects with the catalog keys (id from the name when absent)', async () => {
    const jsonData = [
      catalogRow({ id: 'test_import_json_01', 'Player Name': 'Test Import Lucas Silva' }, 'CMF', 105),
      catalogRow({ id: 'test_import_json_02', 'Player Name': 'Test Import Mateo Kovac' }, 'CB', 98),
      catalogRow({ 'Player Name': 'Test Import Derived Id' }, 'GK', 96),
    ];

    const parsed = parseJsonContent(jsonData);
    expect(parsed).toHaveLength(3);

    const report = await validatePlayerImport(parsed);
    expect(report.validRows).toBe(3);
    expect(report.newPlayers).toBe(3);

    const result = await executePlayerImport(parsed);
    expect(result.insertedCount).toBe(3);

    const p1 = await prisma.player.findUnique({ where: { id: 'test_import_json_01' } });
    const p2 = await prisma.player.findUnique({ where: { id: 'test_import_json_02' } });
    const p3 = await prisma.player.findUnique({ where: { id: 'player_test_import_derived_id' } });
    expect(p1?.performanceCategory).toBe('STAR');
    expect(p2?.overallRating).toBe(98);
    expect(p3?.primaryPosition).toBe('GK');
  });

  // -------------------------------------------------------------------------
  // 3. Missing required fields
  // -------------------------------------------------------------------------
  it('3. rejects rows missing the name, a stat or the Best Fit', async () => {
    const invalidRows = [
      catalogRow({ 'Player Name': '' }),
      catalogRow({ Finishing: '' }),
      catalogRow({ 'Best Fit': '' }),
    ];

    const report = await validatePlayerImport(invalidRows);
    expect(report.totalRows).toBe(3);
    expect(report.invalidRows).toBe(3);
    expect(report.newPlayers).toBe(0);
    expect(report.errors[0].errors).toContain('Player Name is required');
    expect(report.errors[1].errors.some((e) => e.startsWith('Finishing must be a whole number'))).toBe(true);
    expect(report.errors[2].errors.some((e) => e.startsWith('Best Fit must be one of'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 4. Invalid positions
  // -------------------------------------------------------------------------
  it('4. rejects an unknown Best Fit, and a Best Fit that is not his best position', async () => {
    const report = await validatePlayerImport([
      catalogRow({ 'Best Fit': 'FORWARD' }),
      catalogRow({ 'Best Fit': 'ST' }),
      catalogRow({ 'Best Fit': 'CB', CB: 90 }, 'CF', 100),
    ]);
    expect(report.invalidRows).toBe(3);
    expect(report.errors[0].errors[0]).toMatch(/Best Fit must be one of .*\(got 'FORWARD'\)/);
    expect(report.errors[1].errors[0]).toMatch(/Best Fit must be one of/);
    expect(report.errors[2].errors[0]).toMatch(/Best Fit CB is rated 90, below his best position rating 100 \(CF\)/);
  });

  // -------------------------------------------------------------------------
  // 5. Invalid numeric values
  // -------------------------------------------------------------------------
  it('5. rejects negative, too large, fractional and non-numeric values', async () => {
    const report = await validatePlayerImport([
      catalogRow({ Speed: -5 }),
      catalogRow({ CF: 151 }),
      catalogRow({ Tackling: 7.5 }),
      catalogRow({ Stamina: 'twenty' }),
    ]);
    expect(report.invalidRows).toBe(4);
    expect(report.errors[0].errors[0]).toMatch(/^Speed must be a whole number from 0 to 150/);
    expect(report.errors[1].errors[0]).toMatch(/^CF must be a whole number/);
    expect(report.errors[2].errors[0]).toMatch(/^Tackling must be a whole number/);
    expect(report.errors[3].errors[0]).toMatch(/^Stamina must be a whole number/);
  });

  // -------------------------------------------------------------------------
  // 6. Duplicate IDs within an uploaded file
  // -------------------------------------------------------------------------
  it('6. rejects duplicate IDs within the same import file and flags them', async () => {
    const report = await validatePlayerImport([
      catalogRow({ id: 'dup_file_id_01', 'Player Name': 'Test Import First Instance' }),
      catalogRow({ id: 'dup_file_id_01', 'Player Name': 'Test Import Second Instance' }, 'RWF', 104),
      catalogRow({ id: 'unique_file_id_02', 'Player Name': 'Test Import Unique Record' }, 'CB', 102),
    ]);
    expect(report.totalRows).toBe(3);
    expect(report.duplicateRows).toBe(1);
    expect(report.duplicateIds).toContain('dup_file_id_01');
    expect(report.invalidRows).toBe(1);
    expect(report.errors.some((e) => e.errors[0].includes("Duplicate player ID 'dup_file_id_01'"))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 7. Existing player IDs being skipped
  // -------------------------------------------------------------------------
  it('7. detects existing database player IDs and skips them without failing the batch', async () => {
    const existingPlayer = await prisma.player.findFirst({ where: { id: { startsWith: 'player_' } } });
    expect(existingPlayer).not.toBeNull();
    const existingId = existingPlayer!.id;

    const batch = [catalogRow({ id: existingId, 'Player Name': 'Test Import Should Be Skipped' }, 'CMF', 99)];

    const report = await validatePlayerImport(batch);
    expect(report.existingSkipped).toBe(1);
    expect(report.newPlayers).toBe(0);
    expect(report.existingIds).toContain(existingId);

    const result = await executePlayerImport(batch);
    expect(result.insertedCount).toBe(0);

    const checkDb = await prisma.player.findUnique({ where: { id: existingId } });
    expect(checkDb?.name).toBe(existingPlayer!.name);
    expect(checkDb?.overallRating).toBe(existingPlayer!.overallRating);
  });

  // -------------------------------------------------------------------------
  // 8. Repeated import not creating duplicates (Idempotency)
  // -------------------------------------------------------------------------
  it('8. ensures repeated imports are idempotent and do not duplicate records', async () => {
    const playerRow = [catalogRow({ id: 'test_import_idempotent_01', 'Player Name': 'Test Import Idempotent' }, 'CF', 103)];

    const res1 = await executePlayerImport(playerRow);
    expect(res1.insertedCount).toBe(1);

    const res2 = await executePlayerImport(playerRow);
    expect(res2.insertedCount).toBe(0);
    expect(res2.report.existingSkipped).toBe(1);

    expect(await prisma.player.count({ where: { id: 'test_import_idempotent_01' } })).toBe(1);
  });

  // -------------------------------------------------------------------------
  // 9. Unauthorized users being rejected
  // -------------------------------------------------------------------------
  it('9. rejects unauthorized requests: 401 for unauthenticated, 403 for non-admin users', async () => {
    const unauthReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [], action: 'validate' }),
    });
    expect((await importRouteHandler(unauthReq)).status).toBe(401);

    const normalReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${normalToken}` },
      body: JSON.stringify({ data: [], action: 'validate' }),
    });
    expect((await importRouteHandler(normalReq)).status).toBe(403);

    const adminReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        data: [catalogRow({ id: 'test_import_api_admin_01', 'Player Name': 'Test Import Admin Authorized' }, 'AMF', 106)],
        action: 'confirm',
      }),
    });
    const adminRes = await importRouteHandler(adminReq);
    expect(adminRes.status).toBe(200);
    const adminData = await adminRes.json();
    expect(adminData.success).toBe(true);
    expect(adminData.insertedCount).toBe(1);

    // The response carries the overall, never the individual stats or position ratings.
    expect(adminData.insertedPlayers[0].overallRating).toBe(106);
    expect(adminData.insertedPlayers[0].finishing).toBeUndefined();
    expect(adminData.report.validPlayers[0].overallRating).toBe(106);
    expect(adminData.report.validPlayers[0].finishing).toBeUndefined();
    expect(adminData.report.validPlayers[0].ratingAMF).toBeUndefined();

    const validateReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        data: toCsv([catalogRow({ id: 'test_import_validate_only', 'Player Name': 'Test Import Validate Only' })]),
        format: 'csv',
        action: 'validate',
      }),
    });
    const validateRes = await importRouteHandler(validateReq);
    expect(validateRes.status).toBe(200);
    const validateData = await validateRes.json();
    expect(validateData.report.validPlayers[0].id).toBe('test_import_validate_only');
    expect(validateData.report.validPlayers[0].speed).toBeUndefined();
    expect(await prisma.player.count({ where: { id: 'test_import_validate_only' } })).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 10. Public APIs: overall, Best Fit and key stats only
  // -------------------------------------------------------------------------
  it('10. public player APIs show Best Fit and price for imported players, and no rating of any kind', async () => {
    await executePlayerImport([
      catalogRow({ id: 'test_import_scouting_check_01', 'Player Name': 'Test Import Public Card', Speed: 95, Dribbling: 91 }, 'RWF', 107),
    ]);

    const publicPlayer = await getPlayerById('test_import_scouting_check_01');
    expect(publicPlayer.name).toBe('Test Import Public Card');
    expect(publicPlayer.primaryPosition).toBe('RWF');
    expect(publicPlayer.bestFit).toBe('RWF');
    expect(publicPlayer.basePrice).toBe(12); // the STAR tier price

    const rawDto = publicPlayer as any;
    for (const hidden of ['overallRating', 'keyStats', 'performanceCategory', 'speed', 'dribbling', 'finishing', 'tackling', 'ratingRWF', 'ratingGK', 'pkTaker']) {
      expect(rawDto[hidden]).toBeUndefined();
    }

    const catalog = await getPlayers({ search: 'Test Import Public Card' });
    const catalogPlayer = catalog.players.find((p) => p.id === 'test_import_scouting_check_01') as any;
    expect(catalogPlayer.basePrice).toBe(12);
    expect(catalogPlayer.overallRating).toBeUndefined();
    expect(catalogPlayer.finishing).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // 11. Database transaction failure handling
  // -------------------------------------------------------------------------
  it('11. rolls back transaction cleanly if any database error occurs during batch insert', async () => {
    const mockPrisma = {
      player: {
        findMany: async () => [],
      },
      $transaction: async (fn: any) => {
        const tx = {
          player: {
            create: async (args: any) => {
              if (args.data.id === 'fail_on_second') {
                throw new Error('Simulated database write conflict');
              }
              return args.data;
            },
          },
        };
        return fn(tx);
      },
    };

    const batch = [
      catalogRow({ id: 'ok_first', 'Player Name': 'Test Import P1' }),
      catalogRow({ id: 'fail_on_second', 'Player Name': 'Test Import P2' }, 'CB', 99),
    ];

    await expect(executePlayerImport(batch, mockPrisma as any)).rejects.toThrow('Simulated database write conflict');
  });
});
