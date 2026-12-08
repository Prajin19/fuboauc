/**
 * Deletes the 65 players that were taken out of the catalog on 2026-12-08 (catalog categories
 * F1 "average professional players" and F2 "lower-rated / inconsistent / cult players") from a
 * database seeded before then. Seeding only adds and updates players, and the server draws
 * auction pools from every player in the database, so they stay in play until this is run.
 *
 * Deleting a player also deletes, through the database's foreign keys, whatever rooms hold of
 * them: pool places, auction lots and their bids, purchases, squad places, trade offers and
 * transfers, final-lineup places. Match goals, cards, assists and MVP awards stay, without the
 * link to the player (their text still names him). Purses are not refunded. The dry run lists
 * all of this room by room. It refuses while one of these players is up for bidding in an auction.
 *
 * Uses DATABASE_URL: the environment variable if it is set, otherwise the one in .env.
 *   npx tsx scripts/remove-f1-f2-players.ts            shows what would be deleted, writes nothing
 *   npx tsx scripts/remove-f1-f2-players.ts --apply    deletes them
 */
import { LotStatus } from '@prisma/client';
import { prisma } from '../src/lib/prisma';

/** The seed's ids (`player_<name>`) of the removed players. */
const REMOVED_PLAYER_IDS = [
  // F1
  'player_che_adams', 'player_ryan_fraser', 'player_sean_longstaff', 'player_craig_dawson',
  'player_dan_burn', 'player_stuart_armstrong', 'player_dwight_mcneil', 'player_chris_wood',
  'player_neal_maupay', 'player_jonjo_shelvey', 'player_jeffrey_schlupp', 'player_joel_ward',
  'player_jack_cork', 'player_james_tarkowski', 'player_ben_mee', 'player_matt_targett',
  'player_ashley_westwood', 'player_oliver_norwood', 'player_tom_cairney',
  'player_bobby_de_cordova_reid', 'player_jordan_ayew', 'player_adam_lallana',
  'player_danny_welbeck', 'player_james_milner', 'player_shane_long', 'player_jay_rodriguez',
  'player_jack_stephens', 'player_jamal_lewis', 'player_luke_ayling', 'player_liam_cooper',
  'player_patrick_bamford', 'player_mateusz_klich', 'player_marvelous_nakamba',
  'player_kortney_hause', 'player_jed_steer',
  // F2
  'player_ali_dia', 'player_beb_', 'player_nicklas_bendtner', 'player_massimo_taibi',
  'player_francis_jeffers', 'player_royston_drenthe', 'player_ricky_van_wolfswinkel',
  'player_jozy_altidore', 'player_david_n_gog', 'player_federico_macheda', 'player_yaya_sanogo',
  'player_ravel_morrison', 'player_jordan_rhodes', 'player_will_grigg', 'player_lyle_taylor',
  'player_cauley_woodrow', 'player_matt_smith', 'player_gary_madine', 'player_conor_sammon',
  'player_leon_clarke', 'player_jon_stead', 'player_nile_ranger', 'player_luke_varney',
  'player_simon_cox', 'player_dexter_blackstock', 'player_jamie_mackie', 'player_paul_gallagher',
  'player_david_nugent', 'player_marvin_sordell', 'player_fraizer_campbell',
];

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : 'unknown host';
  } catch {
    return 'unknown host';
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const ids = REMOVED_PLAYER_IDS;
  const [{ database }] = await prisma.$queryRaw<Array<{ database: string }>>`
    SELECT current_database() AS database`;
  console.log(
    `Database: ${database} on ${hostOf(process.env.DATABASE_URL)}${apply ? '' : ' (dry run: nothing is written)'}`
  );

  const present = await prisma.player.count({ where: { id: { in: ids } } });
  console.log(`${present} of the ${ids.length} removed players are in this database.`);
  if (present === 0) return;

  // What the delete takes with it, per room.
  const rows = await prisma.$queryRaw<Array<{ code: string; status: string; kind: string; n: number }>>`
    SELECT r.code, r.status::text AS status, x.kind, count(*)::int AS n
    FROM (
      SELECT "roomId" AS room_id, 'pool places' AS kind FROM "RoomAuctionPlayer" WHERE "playerId" = ANY(${ids})
      UNION ALL SELECT "roomId", 'auction lots' FROM "AuctionLot" WHERE "playerId" = ANY(${ids})
      UNION ALL SELECT l."roomId", 'bids' FROM "Bid" b JOIN "AuctionLot" l ON l.id = b."lotId" WHERE l."playerId" = ANY(${ids})
      UNION ALL SELECT "roomId", 'purchases' FROM "PlayerPurchase" WHERE "playerId" = ANY(${ids})
      UNION ALL SELECT t."roomId", 'squad places' FROM "Squad" s JOIN "Team" t ON t.id = s."teamId" WHERE s."playerId" = ANY(${ids})
      UNION ALL SELECT t."roomId", 'trade offer places' FROM "TradeOfferPlayer" p JOIN "Team" t ON t.id = p."fromTeamId" WHERE p."playerId" = ANY(${ids})
      UNION ALL SELECT t."roomId", 'trade transfers' FROM "TradePlayerTransfer" p JOIN "Team" t ON t.id = p."fromTeamId" WHERE p."playerId" = ANY(${ids})
      UNION ALL SELECT f."roomId", 'final-lineup places' FROM "FinalLineupPlayer" p JOIN "FinalLineup" f ON f.id = p."lineupId" WHERE p."playerId" = ANY(${ids})
      UNION ALL SELECT tr."roomId", 'match events that lose the player link' FROM "MatchEvent" e JOIN "Match" m ON m.id = e."matchId" JOIN "Tournament" tr ON tr.id = m."tournamentId" WHERE e."playerId" = ANY(${ids}) OR e."assistPlayerId" = ANY(${ids})
      UNION ALL SELECT tr."roomId", 'MVP awards that lose the player link' FROM "Match" m JOIN "Tournament" tr ON tr.id = m."tournamentId" WHERE m."mvpPlayerId" = ANY(${ids})
    ) x
    JOIN "Room" r ON r.id = x.room_id
    GROUP BY r.code, r.status, x.kind
    ORDER BY r.code, x.kind`;
  const rooms = new Map<string, string[]>();
  for (const row of rows) {
    const key = `${row.code} (${row.status})`;
    rooms.set(key, [...(rooms.get(key) ?? []), `${row.n} ${row.kind}`]);
  }
  console.log(rooms.size === 0 ? 'No room holds any of them.' : `${rooms.size} rooms hold some of them:`);
  rooms.forEach((parts, room) => console.log(`  ${room}: ${parts.join(', ')}`));

  if (!apply) {
    console.log('Run again with --apply to delete them.');
    return;
  }
  const deleted = await prisma.$transaction(
    async (tx) => {
      const onTheBlock = await tx.auctionLot.findMany({
        where: { playerId: { in: ids }, status: LotStatus.IN_AUCTION },
        select: { room: { select: { code: true } }, player: { select: { name: true } } },
      });
      if (onTheBlock.length) {
        throw new Error(
          `Not deleted: ${onTheBlock.map((l) => `${l.player.name} is up for bidding in room ${l.room.code}`).join('; ')}. ` +
            'Run it again once that lot has closed.'
        );
      }
      return (await tx.player.deleteMany({ where: { id: { in: ids } } })).count;
    },
    { timeout: 60_000 }
  );
  console.log(`Done: ${deleted} players deleted.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
