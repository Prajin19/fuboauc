import { seedPlayersDatabase } from '../src/modules/players/service';
import { prisma } from '../src/lib/prisma';

async function main() {
  console.log('Seeding Football Player Catalog into PostgreSQL...');
  const result = await seedPlayersDatabase();
  console.log(`Successfully seeded ${result.count} world-class football players across all 6 tiers!`);
}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
