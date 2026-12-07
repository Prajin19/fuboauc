import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';
import { assertTestDatabaseIsolation } from '../tests/setup/test-db-guard';
import { seedPlayersDatabase } from '../src/modules/players/service';

async function main() {
  console.log('========================================================');
  console.log('   FANTASY FOOTBALL ARENA — TEST DATABASE SYNC SCRIPT   ');
  console.log('========================================================');

  // 1. Strict safety guard check
  const activeTestDb = await assertTestDatabaseIsolation();
  console.log(`[SAFEGUARD] Verified active test database: "${activeTestDb}"`);

  const testUrl = process.env.DATABASE_URL_TEST!;

  // 2. Safely sync schema with fuboauc_test using prisma db push
  console.log('\n[1/3] Synchronizing Prisma schema with test database...');
  execSync('npx prisma db push --skip-generate', {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
    },
  });

  // 3. Seed initial player catalog into the test database
  console.log('\n[2/3] Seeding test database with football player catalog...');
  const seedResult = await seedPlayersDatabase();
  console.log(`[SUCCESS] Seeded ${seedResult.count} players into "${activeTestDb}".`);

  // 4. Verify test database integrity
  console.log('\n[3/3] Verifying database isolation and record count...');
  const testClient = new PrismaClient({
    datasources: { db: { url: testUrl } },
  });

  try {
    const playerCount = await testClient.player.count();
    const dbNameCheck = await testClient.$queryRawUnsafe<Array<{ current_database: string }>>(
      'SELECT current_database()'
    );
    console.log(`[VERIFIED] Active Database: ${dbNameCheck[0].current_database}`);
    console.log(`[VERIFIED] Total Players in Test DB: ${playerCount}`);
  } finally {
    await testClient.$disconnect();
  }

  console.log('\n========================================================');
  console.log('   TEST DATABASE SYNC & ISOLATION COMPLETE!             ');
  console.log('========================================================');
}

main().catch((err) => {
  console.error('\n[FATAL ERROR during test db sync]:', err.message);
  process.exit(1);
});
