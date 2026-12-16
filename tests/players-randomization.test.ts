import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom } from '../src/modules/rooms/service';
import { seedPlayersDatabase, getPlayers, getPlayerById } from '../src/modules/players/service';
import {
  generateRoomAuctionPool,
  getRoomAuctionPool,
  lockRoomAuctionPool,
  excludePlayerFromPool,
  createPrng,
} from '../src/modules/auction/player-randomization.service';
import { isPlayerEligibleForPosition, isPlayerEligibleForGroup, calculateBasePrice } from '../src/modules/players/rating-pricing';
import { RoomVisibility } from '@prisma/client';

describe('Phase 3 — Player Database & Intelligent Randomization Engine Tests', () => {
  let adminUserId: string;
  let testRoomId1: string;
  let testRoomCode1: string;
  let testRoomId2: string;
  let testRoomCode2: string;

  beforeAll(async () => {
    // 1. Seed player catalog
    const seedResult = await seedPlayersDatabase();
    expect(seedResult.count).toBeGreaterThanOrEqual(155);

    // 2. Register test admin
    const admin = await registerUser({
      email: `scout_admin_${Date.now()}@arena.com`,
      username: `scout_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    // 3. Create two test rooms for isolation testing
    const r1 = await createRoom(adminUserId, {
      name: 'Premier Arena 1',
      visibility: RoomVisibility.PUBLIC,
      playersPerRound: 7,
      initialPurse: 100.0,
    });
    testRoomId1 = r1.id;
    testRoomCode1 = r1.code;

    const r2 = await createRoom(adminUserId, {
      name: 'Premier Arena 2',
      visibility: RoomVisibility.PUBLIC,
      playersPerRound: 7,
      initialPurse: 150.0,
    });
    testRoomId2 = r2.id;
    testRoomCode2 = r2.code;
  });

  afterAll(async () => {
    if (testRoomId1) {
      await prisma.roomAuctionPlayer.deleteMany({ where: { roomId: testRoomId1 } });
      await prisma.room.deleteMany({ where: { id: testRoomId1 } });
    }
    if (testRoomId2) {
      await prisma.roomAuctionPlayer.deleteMany({ where: { roomId: testRoomId2 } });
      await prisma.room.deleteMany({ where: { id: testRoomId2 } });
    }
    if (adminUserId) {
      await prisma.user.deleteMany({ where: { id: adminUserId } });
    }
  });

  it('1. should verify database holds at least 155 unique players across all 4 catalog categories', async () => {
    const totalCount = await prisma.player.count();
    expect(totalCount).toBeGreaterThanOrEqual(155);

    const categories = ['LEGEND', 'STAR', 'ESTABLISHED', 'EMERGING'];
    for (const cat of categories) {
      const count = await prisma.player.count({ where: { performanceCategory: cat as any } });
      expect(count).toBeGreaterThan(0);
    }
  });

  it('2. should verify duplicate prevention during repeated database seeding (upsert safety)', async () => {
    const countBefore = await prisma.player.count();
    const result = await seedPlayersDatabase();
    const countAfter = await prisma.player.count();

    expect(result.count).toBeGreaterThanOrEqual(155);
    expect(countAfter).toBe(countBefore); // No duplicates created
  });

  it('3. should correctly classify player positions into position groups', () => {
    expect(isPlayerEligibleForGroup({ primaryPosition: 'GK' }, 'GOALKEEPER')).toBe(true);
    expect(isPlayerEligibleForGroup({ primaryPosition: 'CB' }, 'DEFENDER')).toBe(true);
    expect(isPlayerEligibleForGroup({ primaryPosition: 'CM' }, 'MIDFIELDER')).toBe(true);
    expect(isPlayerEligibleForGroup({ primaryPosition: 'ST' }, 'ATTACKER')).toBe(true);
  });

  it('4. should correctly honor secondary position eligibility', () => {
    const playerWithSec = { primaryPosition: 'LW' as const, secondaryPosition: 'CAM' as const };
    expect(isPlayerEligibleForPosition(playerWithSec, 'LW')).toBe(true);
    expect(isPlayerEligibleForPosition(playerWithSec, 'CAM')).toBe(true);
    expect(isPlayerEligibleForPosition(playerWithSec, 'ST')).toBe(false);

    expect(isPlayerEligibleForGroup(playerWithSec, 'ATTACKER')).toBe(true);
    expect(isPlayerEligibleForGroup(playerWithSec, 'MIDFIELDER')).toBe(true);
    expect(isPlayerEligibleForGroup(playerWithSec, 'DEFENDER')).toBe(false);
  });

  it('5. should calculate realistic base prices based on rating, category, and room purse scale', () => {
    const legendPrice = calculateBasePrice(96, 'LEGEND', 100.0);
    const starPrice = calculateBasePrice(90, 'STAR', 100.0);
    const emergingPrice = calculateBasePrice(80, 'EMERGING', 100.0);
    const lowerPrice = calculateBasePrice(65, 'LOWER', 100.0);

    expect(legendPrice).toBeGreaterThan(starPrice);
    expect(starPrice).toBeGreaterThan(emergingPrice);
    expect(emergingPrice).toBeGreaterThan(lowerPrice);

    // Purse scaling test ($150M purse should scale prices proportionally)
    const scaledLegend = calculateBasePrice(96, 'LEGEND', 150.0);
    expect(scaledLegend).toBeCloseTo(legendPrice * 1.5, 0);
  });

  it('6. should search and filter the global player catalog accurately', async () => {
    const searchRes = await getPlayers({ search: 'Messi' });
    expect(searchRes.players.length).toBeGreaterThanOrEqual(1);
    // Results are ordered by name (H7: never by hidden rating), so Messi need not be first.
    expect(searchRes.players.some((p) => p.name.includes('Messi'))).toBe(true);

    const defendersRes = await getPlayers({ positionGroup: 'DEFENDER', limit: 10 });
    expect(defendersRes.players.length).toBeGreaterThan(0);
    // The group filter matches primary OR secondary position (unchanged behaviour).
    defendersRes.players.forEach((p) => {
      expect(['CB', 'LB', 'RB'].includes(p.primaryPosition) || ['CB', 'LB', 'RB'].includes(p.secondaryPosition as string)).toBe(true);
    });
  });

  it('7. should generate a room auction pool with exactly 7 players per round by default', async () => {
    const pool = await generateRoomAuctionPool(testRoomId1, {
      totalRounds: 4,
      playersPerRound: 7,
      seed: 'TEST_SEED_DEFAULT_7',
    });

    expect(pool.totalRounds).toBe(4);
    expect(pool.playersPerRound).toBe(7);
    expect(pool.totalPlayers).toBe(28);

    // Verify each round contains exactly 7 players
    pool.rounds.forEach((round) => {
      expect(round.players.length).toBe(7);
    });
  });

  it('8. should enforce positional round composition in generated pools', async () => {
    const pool = await getRoomAuctionPool(testRoomId1);

    pool.rounds.forEach((round) => {
      const gks = round.players.filter((p) => p.position === 'GK').length;
      const defs = round.players.filter((p) => ['CB', 'LB', 'RB'].includes(p.position)).length;
      const mids = round.players.filter((p) => ['CDM', 'CM', 'CAM'].includes(p.position)).length;
      const atts = round.players.filter((p) => ['LW', 'RW', 'ST'].includes(p.position)).length;

      expect(gks).toBe(1); // 1 Goalkeeper
      expect(defs).toBe(2); // 2 Defenders
      expect(mids).toBe(2); // 2 Midfielders
      expect(atts).toBe(2); // 2 Attackers
    });
  });

  it('9. should strictly prevent duplicate players within the same room auction pool', async () => {
    const pool = await getRoomAuctionPool(testRoomId1);
    const allPlayerIds = pool.rounds.flatMap((r) => r.players.map((p) => p.id));
    const uniquePlayerIds = new Set(allPlayerIds);

    expect(uniquePlayerIds.size).toBe(allPlayerIds.length);
  });

  it('10. should guarantee independent player selection across different rooms', async () => {
    // Generate pool for Room 2 with a different seed
    const pool2 = await generateRoomAuctionPool(testRoomId2, {
      totalRounds: 4,
      playersPerRound: 7,
      seed: 'TEST_SEED_ROOM_2',
    });

    const pool1 = await getRoomAuctionPool(testRoomId1);

    const r1Order = pool1.rounds[0].players.map((p) => p.id).join(',');
    const r2Order = pool2.rounds[0].players.map((p) => p.id).join(',');

    // Sequences must be independent
    expect(r1Order).not.toBe(r2Order);
  });

  it('11. should produce 100% deterministic results when using the exact same random seed', async () => {
    const fixedSeed = 'DETERMINISTIC_SEED_XYZ_999';

    // Run 1
    const run1 = await generateRoomAuctionPool(testRoomId1, {
      totalRounds: 3,
      playersPerRound: 7,
      seed: fixedSeed,
    }, true);

    const run1PlayerIds = run1.rounds.flatMap((r) => r.players.map((p) => p.id));
    const default1 = await generateRoomAuctionPool(testRoomId1, { seed: fixedSeed }, true);

    // Re-seeding the catalog in parallel files (upserts) moves rows on disk, which changes the
    // order of an unordered read. Do the same here: rewrite the first catalog rows in disk order
    // with their own values, so a draw that depended on row order would now pick differently.
    const diskOrder = await prisma.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "Player" LIMIT 20');
    await prisma.$executeRawUnsafe(
      'UPDATE "Player" SET "name" = "name" WHERE "id" = ANY($1)',
      diskOrder.map((p) => p.id)
    );

    // Run 2 with the same seed
    const run2 = await generateRoomAuctionPool(testRoomId1, {
      totalRounds: 3,
      playersPerRound: 7,
      seed: fixedSeed,
    }, true);

    const run2PlayerIds = run2.rounds.flatMap((r) => r.players.map((p) => p.id));

    expect(run1PlayerIds).toEqual(run2PlayerIds);

    // The default draw (a playable pool per team) is just as deterministic.
    const default2 = await generateRoomAuctionPool(testRoomId1, { seed: fixedSeed }, true);
    const ids = (pool: typeof default1) => pool.rounds.flatMap((r) => r.players.map((p) => p.id));
    expect(ids(default1).length).toBeGreaterThan(0);
    expect(ids(default2)).toEqual(ids(default1));
  });

  it('12. should produce different player sequences with different seeds', async () => {
    const runA = await generateRoomAuctionPool(testRoomId1, {
      totalRounds: 3,
      playersPerRound: 7,
      seed: 'SEED_ALPHA',
    }, true);

    const runB = await generateRoomAuctionPool(testRoomId1, {
      totalRounds: 3,
      playersPerRound: 7,
      seed: 'SEED_BETA',
    }, true);

    const idsA = runA.rounds.flatMap((r) => r.players.map((p) => p.id));
    const idsB = runB.rounds.flatMap((r) => r.players.map((p) => p.id));

    expect(idsA).not.toEqual(idsB);
  });

  it('13. should allow exclusion of a player before sequence locking', async () => {
    const pool = await getRoomAuctionPool(testRoomId1);
    const targetPlayer = pool.rounds[0].players[0];

    const success = await excludePlayerFromPool(adminUserId, testRoomId1, targetPlayer.id);
    expect(success).toBe(true);

    const updatedPool = await getRoomAuctionPool(testRoomId1);
    const remainingIds = updatedPool.rounds.flatMap((r) => r.players.map((p) => p.id));
    expect(remainingIds).not.toContain(targetPlayer.id);
  });

  it('14. should lock auction sequence and prohibit regeneration after locking', async () => {
    await lockRoomAuctionPool(adminUserId, testRoomId1);

    // Attempting to regenerate must now throw an error
    await expect(generateRoomAuctionPool(testRoomId1, {}, false)).rejects.toThrow(
      /pool sequence is locked/i
    );

    // Attempting to exclude players must now throw an error
    await expect(excludePlayerFromPool(adminUserId, testRoomId1, 'any_id')).rejects.toThrow(
      /cannot exclude players after the auction pool is locked/i
    );
  });
});
