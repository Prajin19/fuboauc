/**
 * Copies the photo links in src/modules/players/data/player-photos.ts into a database that
 * already has its players (the seed sets them in new databases). Only Player.photoUrl changes,
 * and only for the players listed there.
 *
 * Uses DATABASE_URL: the environment variable if it is set, otherwise the one in .env.
 *   npx tsx scripts/apply-player-photos.ts            shows what would change, writes nothing
 *   npx tsx scripts/apply-player-photos.ts --apply    writes the changes
 */
import { prisma } from '../src/lib/prisma';
import { PLAYER_PHOTOS } from '../src/modules/players/data/player-photos';

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : 'unknown host';
  } catch {
    return 'unknown host';
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const [{ database }] = await prisma.$queryRaw<Array<{ database: string }>>`
    SELECT current_database() AS database`;
  console.log(
    `Database: ${database} on ${hostOf(process.env.DATABASE_URL)}${apply ? '' : ' (dry run: nothing is written)'}`
  );

  const ids = Object.keys(PLAYER_PHOTOS);
  const players = await prisma.player.findMany({
    where: { id: { in: ids } },
    select: { id: true, photoUrl: true },
  });
  const current = new Map(players.map((p) => [p.id, p.photoUrl]));
  const missing = ids.filter((id) => !current.has(id));
  const toSet = ids.filter((id) => current.has(id) && current.get(id) !== PLAYER_PHOTOS[id]);

  console.log(
    `${ids.length} photos listed: ${toSet.length} to set, ${ids.length - toSet.length - missing.length} ` +
      `already set, ${missing.length} players not in this database.`
  );
  if (missing.length) console.log(`Not in this database: ${missing.join(', ')}`);

  if (!apply) {
    if (toSet.length) console.log('Run again with --apply to write them.');
    return;
  }
  for (const id of toSet) {
    await prisma.player.update({ where: { id }, data: { photoUrl: PLAYER_PHOTOS[id] } });
  }
  console.log(`Done: ${toSet.length} players updated.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
