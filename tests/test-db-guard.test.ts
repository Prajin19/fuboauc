import { describe, it, expect } from 'vitest';
import {
  parseDatabaseName,
  syncAssertTestDatabaseConfig,
  assertLiveTestDatabaseIdentity,
} from './setup/test-db-guard';
import { prisma } from '../src/lib/prisma';

describe('Fix 6 — Test Database Isolation & Safeguard Tests', () => {
  it('1. should parse database name correctly from various PostgreSQL URLs', () => {
    expect(parseDatabaseName('postgresql://user:pass@localhost:5432/fuboauc_test?schema=public')).toBe('fuboauc_test');
    expect(parseDatabaseName('postgresql://localhost:5432/my_app_test')).toBe('my_app_test');
    expect(parseDatabaseName('postgres://user:pass@host/custom_test_db')).toBe('custom_test_db');
  });

  it('2. should reject when DATABASE_URL_TEST is missing or empty', () => {
    const original = process.env.DATABASE_URL_TEST;
    try {
      delete process.env.DATABASE_URL_TEST;
      expect(() => syncAssertTestDatabaseConfig()).toThrow(
        /DATABASE_URL_TEST is not configured or empty/
      );

      process.env.DATABASE_URL_TEST = '   ';
      expect(() => syncAssertTestDatabaseConfig()).toThrow(
        /DATABASE_URL_TEST is not configured or empty/
      );
    } finally {
      process.env.DATABASE_URL_TEST = original;
    }
  });

  it('3. should reject when DATABASE_URL_TEST points directly to development database "fuboauc"', () => {
    const original = process.env.DATABASE_URL_TEST;
    try {
      process.env.DATABASE_URL_TEST = 'postgresql://vms_user:pass@localhost:5432/fuboauc?schema=public';
      expect(() => syncAssertTestDatabaseConfig()).toThrow(
        /DATABASE_URL_TEST points directly to the development database 'fuboauc'/
      );
    } finally {
      process.env.DATABASE_URL_TEST = original;
    }
  });

  it('4. should reject database names that do not contain "_test"', () => {
    const original = process.env.DATABASE_URL_TEST;
    try {
      process.env.DATABASE_URL_TEST = 'postgresql://vms_user:pass@localhost:5432/fuboauc_staging?schema=public';
      expect(() => syncAssertTestDatabaseConfig()).toThrow(
        /does not satisfy the '_test' naming convention/
      );

      process.env.DATABASE_URL_TEST = 'postgresql://vms_user:pass@localhost:5432/production_db?schema=public';
      expect(() => syncAssertTestDatabaseConfig()).toThrow(
        /does not satisfy the '_test' naming convention/
      );
    } finally {
      process.env.DATABASE_URL_TEST = original;
    }
  });

  it('5. should positively verify that live connection returns "fuboauc_test" via SELECT current_database()', async () => {
    const testUrl = process.env.DATABASE_URL_TEST!;
    expect(testUrl).toBeDefined();

    // Verify using guard's live assertion
    const verifiedDbName = await assertLiveTestDatabaseIdentity(testUrl, 'fuboauc_test');
    expect(verifiedDbName).toBe('fuboauc_test');

    // Verify using application prisma client
    const rows = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>(
      'SELECT current_database()'
    );
    expect(rows[0]?.current_database).toBe('fuboauc_test');
    expect(rows[0]?.current_database).not.toBe('fuboauc');
  });

  it('6. should reject live connection if database reported by SELECT current_database() does not match', async () => {
    const testUrl = process.env.DATABASE_URL_TEST!;
    // Deliberately pass wrong expected database name
    await expect(assertLiveTestDatabaseIdentity(testUrl, 'wrong_expected_test')).rejects.toThrow(
      /Database mismatch/
    );
  });
});
