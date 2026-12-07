import { PrismaClient } from '@prisma/client';
import { TEST_DB_FILE_LOCK_KEY } from './db-file-lock-flag';

/**
 * Cross-file database isolation for tests that mutate SHARED catalog data.
 *
 * Every test file holds a PostgreSQL advisory lock on one well-known key for its
 * whole lifetime, on a dedicated single-connection client (advisory locks are
 * per session):
 *   - normal files take it in SHARED mode, so they still run in parallel;
 *   - files that declare `markTestFileExclusive()` take it in EXCLUSIVE mode, so they
 *     run only while no other test file is running (and vice versa).
 *
 * PostgreSQL queues new shared requests behind a waiting exclusive request, so the
 * exclusive file cannot be starved. Locks are released in afterAll, and automatically
 * if the worker dies (the session closes). Runs only against the database already
 * validated by tests/setup/test-db-guard.ts (DATABASE_URL_TEST, must be *_test).
 */

/** Waiting for the exclusive window can take as long as the longest running file. */
const LOCK_WAIT_TIMEOUT_MS = 600_000;

/** Set by markTestFileExclusive() in tests/setup/db-file-lock-flag.ts. */
const globalForLock = globalThis as unknown as {
  __testDbExclusive?: boolean;
};

function singleConnectionUrl(url: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}connection_limit=1`;
}

let lockClient: PrismaClient | null = null;
let lockMode: 'shared' | 'exclusive' | null = null;

const g = globalThis as any;
if (typeof g.beforeAll === 'function' && typeof g.afterAll === 'function') {
  g.beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST;
    if (!testUrl) {
      throw new Error('[TEST-DB-LOCK] DATABASE_URL_TEST is not configured.');
    }

    lockClient = new PrismaClient({ datasources: { db: { url: singleConnectionUrl(testUrl) } } });
    lockMode = globalForLock.__testDbExclusive ? 'exclusive' : 'shared';

    // pg_advisory_lock* returns void; $executeRaw avoids deserializing the result.
    if (lockMode === 'exclusive') {
      await lockClient.$executeRawUnsafe(`SELECT pg_advisory_lock(${TEST_DB_FILE_LOCK_KEY})`);
    } else {
      await lockClient.$executeRawUnsafe(`SELECT pg_advisory_lock_shared(${TEST_DB_FILE_LOCK_KEY})`);
    }
  }, LOCK_WAIT_TIMEOUT_MS);

  g.afterAll(async () => {
    if (!lockClient) return;
    try {
      if (lockMode === 'exclusive') {
        await lockClient.$executeRawUnsafe(`SELECT pg_advisory_unlock(${TEST_DB_FILE_LOCK_KEY})`);
      } else if (lockMode === 'shared') {
        await lockClient.$executeRawUnsafe(`SELECT pg_advisory_unlock_shared(${TEST_DB_FILE_LOCK_KEY})`);
      }
    } finally {
      await lockClient.$disconnect(); // closing the session also releases any advisory lock
      lockClient = null;
      lockMode = null;
    }
  });
}
