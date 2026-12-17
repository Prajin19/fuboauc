import { loadPlayerCatalog, seedPlayersDatabase } from '../src/modules/players/service';
import { unmatchedNationalities } from '../src/modules/players/nationality-codes';
import { prisma } from '../src/lib/prisma';

async function main() {
  console.log('Loading the player catalog (prisma/data/players.csv)...');
  const result = await seedPlayersDatabase();
  console.log(`Loaded ${result.count} players (added or updated; running it again changes nothing).`);
  // Flag codes are merged by name from prisma/data/nationality.csv: report the names that did not match.
  const { playersWithoutCode, namesWithoutPlayer } = unmatchedNationalities(loadPlayerCatalog().map((p) => p.name));
  if (playersWithoutCode.length) console.warn(`No flag code for ${playersWithoutCode.length} player(s): ${playersWithoutCode.join(', ')}`);
  if (namesWithoutPlayer.length) console.warn(`nationality.csv names matching no player: ${namesWithoutPlayer.join(', ')}`);
  if (!playersWithoutCode.length && !namesWithoutPlayer.length) console.log('Flag codes: every player matched.');
}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
