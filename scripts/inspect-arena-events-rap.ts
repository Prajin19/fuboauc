import { PrismaClient } from '@prisma/client';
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

async function run() {
  const prisma = new PrismaClient({
    datasources: { db: { url: getDevDatabaseUrl() } },
  });

  try {
    const arenaRoomId = 'cmwrsinn300042en7b741v4ir';
    const assessmentData = JSON.parse(fs.readFileSync('dev-db-cleanup-assessment.json', 'utf8'));
    const contamPlayerIds: string[] = assessmentData.contaminatedPlayers.map((p: any) => p.id);

    // 1. All Arena AuctionEvents with contaminated playerId
    const arenaContamEvents = await prisma.auctionEvent.findMany({
      where: {
        roomId: arenaRoomId,
        playerId: { in: contamPlayerIds },
      },
      orderBy: { timestamp: 'asc' },
    });

    console.log(`=== CONTAMINATED AUCTION EVENTS IN ARENA: ${arenaContamEvents.length} ===`);
    for (const e of arenaContamEvents) {
      console.log(`Event ID: ${e.id} | Type: ${e.type} | PlayerId: ${e.playerId} | Amount: ${e.amount} | Details: ${JSON.stringify(e.details)}`);
    }

    // 2. All Arena RoomAuctionPlayer with contaminated playerId
    const arenaContamRap = await prisma.roomAuctionPlayer.findMany({
      where: {
        roomId: arenaRoomId,
        playerId: { in: contamPlayerIds },
      },
      include: { player: true },
      orderBy: [{ assignedRound: 'asc' }, { selectionOrder: 'asc' }],
    });

    console.log(`\n=== CONTAMINATED ROOM AUCTION PLAYERS IN ARENA: ${arenaContamRap.length} ===`);
    for (const rap of arenaContamRap) {
      console.log(`RAP ID: ${rap.id} | Player: ${rap.player.name} (${rap.playerId}) | Round: ${rap.assignedRound} | Order: ${rap.selectionOrder} | Status: ${rap.status} | BaseSnapshot: ${rap.basePriceSnapshot}`);
    }

    // 3. Check official catalog counterparts in Arena RAP
    const officialAlisson = await prisma.player.findFirst({ where: { name: 'Alisson Becker', NOT: { id: { in: contamPlayerIds } } } });
    const officialSalah = await prisma.player.findFirst({ where: { name: 'Mohamed Salah', NOT: { id: { in: contamPlayerIds } } } });
    const officialDias = await prisma.player.findFirst({ where: { name: 'Ruben Dias', NOT: { id: { in: contamPlayerIds } } } });

    const officialInRap = await prisma.roomAuctionPlayer.findMany({
      where: {
        roomId: arenaRoomId,
        playerId: { in: [officialAlisson!.id, officialSalah!.id, officialDias!.id] },
      },
    });
    console.log(`\n=== OFFICIAL VERSIONS ALREADY IN ARENA RAP: ${officialInRap.length} ===`);
    officialInRap.forEach((r) => console.log(`Official in RAP: ${r.playerId} Round: ${r.assignedRound} Order: ${r.selectionOrder}`));

    // 4. Non-Arena AuctionEvents
    const nonArenaEventsCount = await prisma.auctionEvent.count({
      where: {
        roomId: { not: arenaRoomId },
        playerId: { in: contamPlayerIds },
      },
    });
    console.log(`\n=== NON-ARENA AUCTION EVENTS WITH CONTAMINATED PLAYER: ${nonArenaEventsCount} ===`);
  } finally {
    await prisma.$disconnect();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
