import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

let hasAttemptedEnvLoad = false;

/**
 * Defensive .env loader to ensure DATABASE_URL_TEST is available even if Vitest
 * or Node worker hasn't initialized environment variables.
 */
export function loadEnvIfMissing(): void {
  if (hasAttemptedEnvLoad) return;
  hasAttemptedEnvLoad = true;

  if (process.env.DATABASE_URL_TEST !== undefined) return;

  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    try {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const eqIdx = line.indexOf('=');
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore read errors; validation below will catch missing variables
    }
  }
}

/**
 * Parses the database name from a PostgreSQL connection string.
 */
export function parseDatabaseName(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const dbName = parsed.pathname.replace(/^\//, '');
    if (!dbName) {
      throw new Error(`Empty database path in URL`);
    }
    return dbName;
  } catch {
    const match = urlStr.match(/\/([^/?#]+)(\?|$)/);
    if (!match || !match[1]) {
      throw new Error(`[TEST-DB-GUARD FATAL] Cannot parse database name from connection URL: "${urlStr}"`);
    }
    return match[1];
  }
}

/**
 * Synchronous static guard:
 * Validates environment configuration and sets process.env.DATABASE_URL
 * before any test file can import or instantiate PrismaClient.
 */
export function syncAssertTestDatabaseConfig(): { testUrl: string; dbName: string } {
  loadEnvIfMissing();

  const testUrl = process.env.DATABASE_URL_TEST;

  // 1. Guard against missing or empty configuration
  if (!testUrl || testUrl.trim() === '') {
    throw new Error(
      `[TEST-DB-GUARD FATAL] DATABASE_URL_TEST is not configured or empty.\n` +
      `Automated tests require an isolated test database and will NOT fall back to development.\n` +
      `Please configure DATABASE_URL_TEST in .env (e.g. postgresql://user:password@localhost:5432/fuboauc_test?schema=public).`
    );
  }

  // 2. Parse database name from URL
  const parsedDbName = parseDatabaseName(testUrl);

  // 3. Reject development database
  if (parsedDbName.toLowerCase() === 'fuboauc') {
    throw new Error(
      `[TEST-DB-GUARD FATAL] Security violation: DATABASE_URL_TEST points directly to the development database 'fuboauc'.\n` +
      `Tests are aborted immediately to prevent development data contamination.`
    );
  }

  // 4. Reject databases not matching _test convention
  if (!parsedDbName.includes('_test')) {
    throw new Error(
      `[TEST-DB-GUARD FATAL] Security violation: Target test database '${parsedDbName}' does not satisfy the '_test' naming convention.\n` +
      `Test database names must contain '_test' (e.g. 'fuboauc_test'). Tests aborted.`
    );
  }

  // 5. Override process.env.DATABASE_URL so any PrismaClient instantiation uses testUrl
  process.env.DATABASE_URL = testUrl;

  // Reset any pre-cached global Prisma instance to avoid using stale dev connection
  if ((globalThis as any).prisma) {
    (globalThis as any).prisma = undefined;
  }

  return { testUrl, dbName: parsedDbName };
}

/**
 * Asynchronous live connection guard:
 * Connects directly to the test URL and verifies `SELECT current_database()`
 * before allowing any test, seed, or migration operation to proceed.
 */
export async function assertLiveTestDatabaseIdentity(testUrl: string, expectedDbName: string): Promise<string> {
  const verifyClient = new PrismaClient({
    datasources: {
      db: { url: testUrl },
    },
  });

  try {
    const result = await verifyClient.$queryRawUnsafe<Array<{ current_database: string }>>(
      'SELECT current_database()'
    );

    const actualConnectedDb = result[0]?.current_database;

    if (!actualConnectedDb) {
      throw new Error(`[TEST-DB-GUARD FATAL] SELECT current_database() returned empty result.`);
    }

    if (actualConnectedDb.toLowerCase() === 'fuboauc') {
      throw new Error(
        `[TEST-DB-GUARD FATAL] Live connection check failed: Active database is 'fuboauc' (DEVELOPMENT DATABASE).\n` +
        `Tests aborted immediately.`
      );
    }

    if (!actualConnectedDb.includes('_test')) {
      throw new Error(
        `[TEST-DB-GUARD FATAL] Live connection check failed: Active database '${actualConnectedDb}' does not contain '_test'.\n` +
        `Tests aborted.`
      );
    }

    if (actualConnectedDb !== expectedDbName) {
      throw new Error(
        `[TEST-DB-GUARD FATAL] Database mismatch: Connected database '${actualConnectedDb}' does not match URL database '${expectedDbName}'.`
      );
    }

    console.log(`[TEST-DB-GUARD] Target database positively verified: '${actualConnectedDb}' via SELECT current_database()`);
    return actualConnectedDb;
  } finally {
    await verifyClient.$disconnect();
  }
}

/**
 * Combined guard: executes both static URL validation and live connection check.
 */
export async function assertTestDatabaseIsolation(): Promise<string> {
  const { testUrl, dbName } = syncAssertTestDatabaseConfig();
  return assertLiveTestDatabaseIdentity(testUrl, dbName);
}

// 1. Synchronous validation & DATABASE_URL override immediately at module load time
const activeConfig = syncAssertTestDatabaseConfig();

// 2. Vitest beforeAll hook to verify live connection before test suite execution
const globalBeforeAll = (globalThis as any).beforeAll;
if (typeof globalBeforeAll === 'function') {
  globalBeforeAll(async () => {
    await assertLiveTestDatabaseIdentity(activeConfig.testUrl, activeConfig.dbName);
  });
}
