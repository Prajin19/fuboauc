import { describe, it, expect } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { TEST_DB_FILE_LOCK_KEY } from './setup/db-file-lock-flag';

/**
 * Verifies the cross-file isolation provided by tests/setup/db-file-lock.ts:
 * a normal test file holds the shared lock, so an exclusive request (what
 * player-import.test.ts takes) cannot be granted while this file is running.
 */
describe('Test-database file lock', () => {
  it('this file holds the shared advisory lock', async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');

    const shared = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT COUNT(*) AS n FROM pg_locks
       WHERE locktype = 'advisory' AND classid = 0 AND objid = ${TEST_DB_FILE_LOCK_KEY} AND objsubid = 1
         AND mode = 'ShareLock' AND granted`
    );
    expect(Number(shared[0].n)).toBeGreaterThanOrEqual(1);
  });

  it('an exclusive request is refused while any normal file is running', async () => {
    const url = process.env.DATABASE_URL_TEST!;
    const probe = new PrismaClient({
      datasources: { db: { url: `${url}${url.includes('?') ? '&' : '?'}connection_limit=1` } },
    });
    try {
      const [{ ok }] = await probe.$queryRawUnsafe<Array<{ ok: boolean }>>(
        `SELECT pg_try_advisory_lock(${TEST_DB_FILE_LOCK_KEY}) AS ok`
      );
      if (ok) {
        await probe.$executeRawUnsafe(`SELECT pg_advisory_unlock(${TEST_DB_FILE_LOCK_KEY})`);
      }
      expect(ok).toBe(false);
    } finally {
      await probe.$disconnect();
    }
  });
});
