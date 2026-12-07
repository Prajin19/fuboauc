import { PrismaClient } from '@prisma/client';
import { INITIAL_PLAYER_CATALOG } from '../src/modules/players/data/players-catalog';
import * as fs from 'fs';
import * as path from 'path';

function getDevDatabaseUrl(): string {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('DATABASE_URL=')) {
        return trimmed.replace(/^DATABASE_URL=/, '').replace(/^["']|["']$/g, '').trim();
      }
    }
  }
  return process.env.DATABASE_URL || '';
}

async function runAudit() {
  const devUrl = getDevDatabaseUrl();
  console.log(`[AUDIT] Connecting to development database...`);
  
  const prisma = new PrismaClient({
    datasources: {
      db: { url: devUrl },
    },
  });

  try {
    // 1. Verify current database
    const dbNameResult: any = await prisma.$queryRawUnsafe('SELECT current_database() as db');
    const liveDbName = dbNameResult[0]?.db;
    console.log(`[AUDIT] Confirmed live database: "${liveDbName}"`);

    // 2. Query all players
    const allPlayers = await prisma.player.findMany({
      orderBy: { createdAt: 'asc' },
    });
    console.log(`[AUDIT] Total player records in '${liveDbName}': ${allPlayers.length}`);

    // 3. Compare with INITIAL_PLAYER_CATALOG
    console.log(`[AUDIT] Official catalog size: ${INITIAL_PLAYER_CATALOG.length}`);
    const catalogMapByName = new Map<string, any>();
    const catalogMapById = new Map<string, any>();

    for (const p of INITIAL_PLAYER_CATALOG) {
      const generatedId = p.id || `player_${p.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      catalogMapByName.set(p.name.toLowerCase().trim(), p);
      catalogMapById.set(generatedId, p);
    }

    const matchedCatalogPlayers: any[] = [];
    const nonCatalogPlayers: any[] = [];

    for (const p of allPlayers) {
      const nameKey = p.name.toLowerCase().trim();
      if (catalogMapByName.has(nameKey) || catalogMapById.has(p.id)) {
        matchedCatalogPlayers.push(p);
      } else {
        // Query foreign key references for non-catalog player
        const [squadRefs, lotRefs, poolRefs, purchaseRefs] = await Promise.all([
          prisma.squad.count({ where: { playerId: p.id } }),
          prisma.auctionLot.count({ where: { playerId: p.id } }),
          prisma.roomAuctionPlayer.count({ where: { playerId: p.id } }),
          prisma.playerPurchase.count({ where: { playerId: p.id } }),
        ]);

        nonCatalogPlayers.push({
          id: p.id,
          name: p.name,
          primaryPosition: p.primaryPosition,
          overallRating: p.overallRating,
          performanceCategory: p.performanceCategory,
          createdAt: p.createdAt,
          references: {
            squad: squadRefs,
            lots: lotRefs,
            auctionPool: poolRefs,
            purchases: purchaseRefs,
          },
        });
      }
    }

    console.log('\n=== DEVELOPMENT DATABASE PLAYER AUDIT REPORT ===');
    console.log(`Database Target: ${liveDbName}`);
    console.log(`Total Player Records in DB: ${allPlayers.length}`);
    console.log(`Expected Catalog Players: ${INITIAL_PLAYER_CATALOG.length}`);
    console.log(`Catalog Players Matched: ${matchedCatalogPlayers.length}`);
    console.log(`Non-Catalog / Contaminated Players Found: ${nonCatalogPlayers.length}`);

    if (nonCatalogPlayers.length > 0) {
      console.log('\n--- DETECTED CONTAMINATED / TEST PLAYER RECORDS ---');
      for (const cp of nonCatalogPlayers) {
        console.log(`- ID: "${cp.id}" | Name: "${cp.name}" | Rating: ${cp.overallRating} | Cat: ${cp.performanceCategory} | CreatedAt: ${cp.createdAt.toISOString()}`);
        console.log(`  References -> Squads: ${cp.references.squad}, Lots: ${cp.references.lots}, Pool: ${cp.references.auctionPool}, Purchases: ${cp.references.purchases}`);
      }
    } else {
      console.log('\n[AUDIT] Zero non-catalog player records found.');
    }

    const missingCatalogPlayers = INITIAL_PLAYER_CATALOG.filter(
      (cp) => !matchedCatalogPlayers.some((p) => p.name.toLowerCase().trim() === cp.name.toLowerCase().trim())
    );
    console.log(`Catalog Players Missing from DB: ${missingCatalogPlayers.length}`);
    if (missingCatalogPlayers.length > 0) {
      console.log('--- MISSING CATALOG PLAYERS ---');
      missingCatalogPlayers.slice(0, 10).forEach((p) => console.log(`- ${p.name} (${p.primaryPosition})`));
      if (missingCatalogPlayers.length > 10) {
        console.log(`  ... and ${missingCatalogPlayers.length - 10} more`);
      }
    }

    console.log('================================================\n');
  } finally {
    await prisma.$disconnect();
  }
}

runAudit().catch((err) => {
  console.error('[AUDIT FATAL ERROR]', err);
  process.exit(1);
});
