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

  it('1. successfully parses, validates, and imports valid CSV player data', async () => {
    const csvData = `id,name,position,nationality,age,basePrice,pace,shooting,passing,dribbling,defending,physical,overallRating
test_import_csv_01,Gabriel Martin,LW,Brazil,23,6.5,88,82,78,86,45,74,84`;

    const parsed = parseCsvContent(csvData);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).toBe('test_import_csv_01');
    expect(parsed[0].primaryPosition).toBe('LW');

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

    // Verify DB record in fuboauc_test
    const dbRecord = await prisma.player.findUnique({
      where: { id: 'test_import_csv_01' },
    });
    expect(dbRecord).not.toBeNull();
    expect(dbRecord?.name).toBe('Gabriel Martin');
    expect(dbRecord?.primaryPosition).toBe('LW');
    expect(dbRecord?.nationality).toBe('Brazil');
    expect(dbRecord?.overallRating).toBe(84);
    expect(dbRecord?.basePrice).toBe(6.5);
  });

  // -------------------------------------------------------------------------
  // 2. Valid JSON import
  // -------------------------------------------------------------------------
  it('2. successfully parses, validates, and imports valid JSON player data', async () => {
    const jsonData = [
      {
        id: 'test_import_json_01',
        name: 'Lucas Silva',
        position: 'CM',
        nationality: 'Portugal',
        age: 26,
        basePrice: 5.0,
        pace: 76,
        shooting: 74,
        passing: 84,
        dribbling: 80,
        defending: 72,
        physical: 76,
        overallRating: 82,
      },
      {
        id: 'test_import_json_02',
        name: 'Mateo Kovac',
        primaryPosition: 'CB',
        nationality: 'Croatia',
        age: 28,
        pace: 72,
        shooting: 50,
        passing: 68,
        dribbling: 66,
        defending: 85,
        physical: 82,
        overallRating: 83,
      },
    ];

    const parsed = parseJsonContent(jsonData);
    expect(parsed).toHaveLength(2);

    const report = await validatePlayerImport(parsed);
    expect(report.totalRows).toBe(2);
    expect(report.validRows).toBe(2);
    expect(report.newPlayers).toBe(2);

    const result = await executePlayerImport(parsed);
    expect(result.success).toBe(true);
    expect(result.insertedCount).toBe(2);

    const p1 = await prisma.player.findUnique({ where: { id: 'test_import_json_01' } });
    const p2 = await prisma.player.findUnique({ where: { id: 'test_import_json_02' } });
    expect(p1?.name).toBe('Lucas Silva');
    expect(p2?.name).toBe('Mateo Kovac');
  });

  // -------------------------------------------------------------------------
  // 3. Missing required fields
  // -------------------------------------------------------------------------
  it('3. rejects rows with missing required fields (ID, name, position, nationality)', async () => {
    const invalidRows = [
      { name: 'Missing ID', position: 'ST', nationality: 'France', age: 24, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      { id: 'missing_name', position: 'CB', nationality: 'Spain', age: 25, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      { id: 'missing_pos', name: 'No Position', nationality: 'Italy', age: 26, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      { id: 'missing_nat', name: 'No Nation', position: 'GK', age: 27, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
    ];

    const report = await validatePlayerImport(invalidRows);
    expect(report.totalRows).toBe(4);
    expect(report.invalidRows).toBe(4);
    expect(report.validRows).toBe(0);
    expect(report.newPlayers).toBe(0);
    expect(report.errors[0].errors).toContain('Player ID is required');
    expect(report.errors[1].errors).toContain('Player name is required');
    expect(report.errors[2].errors).toContain('Primary position is required');
    expect(report.errors[3].errors).toContain('Nationality is required');
  });

  // -------------------------------------------------------------------------
  // 4. Invalid positions
  // -------------------------------------------------------------------------
  it('4. rejects rows with invalid or unsupported position names', async () => {
    const badPositions = [
      { id: 'bad_pos_1', name: 'Test Striker', position: 'FORWARD', nationality: 'England', age: 22, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      { id: 'bad_pos_2', name: 'Test Mid', position: 'MID', nationality: 'Germany', age: 23, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      { id: 'bad_pos_3', name: 'Test Goalie', position: 'GOALIE', nationality: 'Spain', age: 24, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
    ];

    const report = await validatePlayerImport(badPositions);
    expect(report.invalidRows).toBe(3);
    expect(report.errors[0].errors.some((e) => e.includes("Position 'FORWARD' is invalid"))).toBe(true);
    expect(report.errors[1].errors.some((e) => e.includes("Position 'MID' is invalid"))).toBe(true);
    expect(report.errors[2].errors.some((e) => e.includes("Position 'GOALIE' is invalid"))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 5. Invalid numeric values
  // -------------------------------------------------------------------------
  it('5. rejects rows with invalid age, overall rating, or attribute numbers', async () => {
    const badNumerics = [
      // Age out of bounds
      { id: 'bad_num_1', name: 'Too Young', position: 'ST', nationality: 'Brazil', age: 10, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      // Overall out of bounds
      { id: 'bad_num_2', name: 'Superhuman', position: 'ST', nationality: 'Brazil', age: 25, overallRating: 150, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      // Stat out of bounds
      { id: 'bad_num_3', name: 'Minus Pace', position: 'ST', nationality: 'Brazil', age: 25, overallRating: 80, pace: -5, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      // Non-numeric string
      { id: 'bad_num_4', name: 'String Stat', position: 'ST', nationality: 'Brazil', age: 'twenty', overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
    ];

    const report = await validatePlayerImport(badNumerics);
    expect(report.invalidRows).toBe(4);
    expect(report.errors[0].errors.some((e) => e.includes('Age must be an integer'))).toBe(true);
    expect(report.errors[1].errors.some((e) => e.includes('Overall rating must be an integer between 40 and 99'))).toBe(true);
    expect(report.errors[2].errors.some((e) => e.includes('Pace must be an integer between 1 and 99'))).toBe(true);
    expect(report.errors[3].errors.some((e) => e.includes('Age must be a valid number'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 6. Duplicate IDs within an uploaded file
  // -------------------------------------------------------------------------
  it('6. rejects duplicate IDs within the same import file and flags them', async () => {
    const fileWithDuplicates = [
      { id: 'dup_file_id_01', name: 'First Instance', position: 'ST', nationality: 'Argentina', age: 25, overallRating: 85, pace: 85, shooting: 85, passing: 85, dribbling: 85, defending: 40, physical: 75 },
      { id: 'dup_file_id_01', name: 'Second Instance', position: 'RW', nationality: 'Argentina', age: 26, overallRating: 86, pace: 86, shooting: 86, passing: 86, dribbling: 86, defending: 40, physical: 75 },
      { id: 'unique_file_id_02', name: 'Unique Record', position: 'CB', nationality: 'France', age: 27, overallRating: 82, pace: 75, shooting: 40, passing: 70, dribbling: 65, defending: 84, physical: 80 },
    ];

    const report = await validatePlayerImport(fileWithDuplicates);
    expect(report.totalRows).toBe(3);
    expect(report.duplicateRows).toBe(1);
    expect(report.duplicateIds).toContain('dup_file_id_01');
    expect(report.invalidRows).toBe(1); // second instance is marked invalid
    expect(report.errors.some((e) => e.errors[0].includes("Duplicate player ID 'dup_file_id_01'"))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 7. Existing player IDs being skipped
  // -------------------------------------------------------------------------
  it('7. detects existing database player IDs and skips them without failing the batch', async () => {
    // Official catalog player already in fuboauc_test
    const existingPlayer = await prisma.player.findFirst();
    expect(existingPlayer).not.toBeNull();
    const existingId = existingPlayer!.id;

    const batch = [
      {
        id: existingId, // already exists
        name: 'Should Be Skipped',
        position: 'CM',
        nationality: 'Spain',
        age: 30,
        overallRating: 85,
        pace: 75,
        shooting: 75,
        passing: 85,
        dribbling: 80,
        defending: 70,
        physical: 75,
      },
    ];

    const report = await validatePlayerImport(batch);
    expect(report.totalRows).toBe(1);
    expect(report.existingSkipped).toBe(1);
    expect(report.newPlayers).toBe(0);
    expect(report.existingIds).toContain(existingId);

    const result = await executePlayerImport(batch);
    expect(result.success).toBe(true);
    expect(result.insertedCount).toBe(0);

    // Verify existing player data was NOT altered
    const checkDb = await prisma.player.findUnique({ where: { id: existingId } });
    expect(checkDb?.name).toBe(existingPlayer!.name);
  });

  // -------------------------------------------------------------------------
  // 8. Repeated import not creating duplicates (Idempotency)
  // -------------------------------------------------------------------------
  it('8. ensures repeated imports are idempotent and do not duplicate records', async () => {
    const playerRow = [
      {
        id: 'test_import_idempotent_01',
        name: 'Idempotent Test Player',
        position: 'ST',
        nationality: 'Italy',
        age: 24,
        overallRating: 81,
        pace: 82,
        shooting: 81,
        passing: 74,
        dribbling: 79,
        defending: 38,
        physical: 75,
      },
    ];

    // First import: inserts 1
    const res1 = await executePlayerImport(playerRow);
    expect(res1.insertedCount).toBe(1);

    // Second import with identical payload: skips 1, inserts 0
    const res2 = await executePlayerImport(playerRow);
    expect(res2.insertedCount).toBe(0);
    expect(res2.report.existingSkipped).toBe(1);
    expect(res2.report.newPlayers).toBe(0);

    // Verify only 1 instance exists in database
    const count = await prisma.player.count({
      where: { id: 'test_import_idempotent_01' },
    });
    expect(count).toBe(1);
  });

  // -------------------------------------------------------------------------
  // 9. Unauthorized users being rejected
  // -------------------------------------------------------------------------
  it('9. rejects unauthorized requests: 401 for unauthenticated, 403 for non-admin users', async () => {
    // 9a. No session token -> 401
    const unauthReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [], action: 'validate' }),
    });
    const unauthRes = await importRouteHandler(unauthReq);
    expect(unauthRes.status).toBe(401);

    // 9b. Normal user with role: USER -> 403
    const normalReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${normalToken}`,
      },
      body: JSON.stringify({ data: [], action: 'validate' }),
    });
    const normalRes = await importRouteHandler(normalReq);
    expect(normalRes.status).toBe(403);

    // 9c. Admin user -> 200 OK (with valid payload)
    const adminReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        data: [
          {
            id: 'test_import_api_admin_01',
            name: 'Admin Authorized Player',
            position: 'CAM',
            nationality: 'Netherlands',
            age: 25,
            overallRating: 84,
            pace: 80,
            shooting: 82,
            passing: 86,
            dribbling: 85,
            defending: 50,
            physical: 70,
          },
        ],
        action: 'confirm',
      }),
    });
    const adminRes = await importRouteHandler(adminReq);
    expect(adminRes.status).toBe(200);
    const adminData = await adminRes.json();
    expect(adminData.success).toBe(true);
    expect(adminData.insertedCount).toBe(1);

    // Verify response does not leak internal numerical ratings
    expect(adminData.insertedPlayers[0].pace).toBeUndefined();
    expect(adminData.insertedPlayers[0].overallRating).toBeUndefined();
    expect(adminData.report.validPlayers[0].pace).toBeUndefined();
    expect(adminData.report.validPlayers[0].overallRating).toBeUndefined();

    // 9d. Validate action response also sanitizes internal ratings
    const validateReq = new NextRequest('http://localhost:3000/api/players/import', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        data: [
          {
            id: 'test_import_validate_only',
            name: 'Validate Only Player',
            position: 'ST',
            nationality: 'France',
            age: 24,
            overallRating: 85,
            pace: 90,
            shooting: 85,
            passing: 75,
            dribbling: 84,
            defending: 40,
            physical: 76,
          },
        ],
        action: 'validate',
      }),
    });
    const validateRes = await importRouteHandler(validateReq);
    expect(validateRes.status).toBe(200);
    const validateData = await validateRes.json();
    expect(validateData.success).toBe(true);
    expect(validateData.report.validPlayers[0].id).toBe('test_import_validate_only');
    expect(validateData.report.validPlayers[0].pace).toBeUndefined();
    expect(validateData.report.validPlayers[0].overallRating).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // 10. Public APIs continuing to hide internal ratings
  // -------------------------------------------------------------------------
  it('10. verifies public player APIs strictly hide numerical ratings for imported players', async () => {
    // Insert a player with ratings
    await executePlayerImport([
      {
        id: 'test_import_scouting_check_01',
        name: 'Hidden Ratings Player',
        position: 'RW',
        nationality: 'Spain',
        age: 22,
        overallRating: 88,
        performanceCategory: 'STAR',
        pace: 92,
        shooting: 84,
        passing: 81,
        dribbling: 89,
        defending: 40,
        physical: 72,
        basePrice: 9.0,
      },
    ]);

    // Query through public service getPlayerById
    const publicPlayer = await getPlayerById('test_import_scouting_check_01');

    // Safe scouting fields must be present
    expect(publicPlayer.id).toBe('test_import_scouting_check_01');
    expect(publicPlayer.name).toBe('Hidden Ratings Player');
    expect(publicPlayer.primaryPosition).toBe('RW');
    expect(publicPlayer.nationality).toBe('Spain');
    expect(publicPlayer.basePrice).toBe(9.0);

    // Internal simulation ratings MUST NOT exist on public DTO
    const rawDto = publicPlayer as any;
    expect(rawDto.overallRating).toBeUndefined();
    expect(rawDto.performanceCategory).toBeUndefined();
    expect(rawDto.pace).toBeUndefined();
    expect(rawDto.shooting).toBeUndefined();
    expect(rawDto.passing).toBeUndefined();
    expect(rawDto.dribbling).toBeUndefined();
    expect(rawDto.defending).toBeUndefined();
    expect(rawDto.physical).toBeUndefined();
    expect(rawDto.goalkeeperRating).toBeUndefined();

    // Catalog listing must also hide internal attributes
    const catalog = await getPlayers({ search: 'Hidden Ratings Player' });
    expect(catalog.players.length).toBeGreaterThan(0);
    const catalogPlayer = catalog.players.find((p) => p.id === 'test_import_scouting_check_01') as any;
    expect(catalogPlayer.overallRating).toBeUndefined();
    expect(catalogPlayer.pace).toBeUndefined();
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
      { id: 'ok_first', name: 'P1', position: 'ST', nationality: 'Brazil', age: 25, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
      { id: 'fail_on_second', name: 'P2', position: 'CB', nationality: 'Brazil', age: 25, overallRating: 80, pace: 80, shooting: 80, passing: 80, dribbling: 80, defending: 80, physical: 80 },
    ];

    await expect(executePlayerImport(batch, mockPrisma as any)).rejects.toThrow('Simulated database write conflict');
  });
});
