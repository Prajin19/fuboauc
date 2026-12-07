/**
 * Opt-in for exclusive database access (see tests/setup/db-file-lock.ts).
 *
 * Call at the top level of a test file that creates or deletes rows other test files
 * can read (for example global Player catalog rows). It only sets a flag; the lock
 * itself is taken by the db-file-lock setup file before the file's own hooks run.
 * Kept separate from the setup file so importing it never registers hooks twice.
 */
/** Stable advisory-lock key shared by every test process that uses the test database. */
export const TEST_DB_FILE_LOCK_KEY = 727_001_337;

export function markTestFileExclusive(): void {
  (globalThis as any).__testDbExclusive = true;
}
