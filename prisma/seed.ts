import { seedPlayersDatabase } from '../src/modules/players/service';
import { prisma } from '../src/lib/prisma';

async function main() {
  console.log('Loading the player catalog (prisma/data/players.csv)...');
  const result = await seedPlayersDatabase();
  console.log(`Loaded ${result.count} players (added or updated; running it again changes nothing).`);
}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
