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

    // Official player IDs
    const officialAlisson = await prisma.player.findFirst({ where: { name: 'Alisson Becker', id: 'player_alisson_becker' } });
    const officialSalah = await prisma.player.findFirst({ where: { name: 'Mohamed Salah', id: 'player_mohamed_salah' } });
    const officialDias = await prisma.player.findFirst({ where: { id: 'player_r_ben_dias' } });

    console.log('Official Alisson:', officialAlisson?.id, officialAlisson?.name);
    console.log('Official Salah:', officialSalah?.id, officialSalah?.name);
    console.log('Official Dias:', officialDias?.id, officialDias?.name);

    // Check Arena RAP
    const rapAlisson = officialAlisson ? await prisma.roomAuctionPlayer.findUnique({ where: { roomId_playerId: { roomId: arenaRoomId, playerId: officialAlisson.id } } }) : null;
    const rapSalah = officialSalah ? await prisma.roomAuctionPlayer.findUnique({ where: { roomId_playerId: { roomId: arenaRoomId, playerId: officialSalah.id } } }) : null;
    const rapDias = officialDias ? await prisma.roomAuctionPlayer.findUnique({ where: { roomId_playerId: { roomId: arenaRoomId, playerId: officialDias.id } } }) : null;

    console.log('Arena RAP - Official Alisson:', rapAlisson ? { id: rapAlisson.id, round: rapAlisson.assignedRound, order: rapAlisson.selectionOrder, status: rapAlisson.status } : 'NOT FOUND');
    console.log('Arena RAP - Official Salah:', rapSalah ? { id: rapSalah.id, round: rapSalah.assignedRound, order: rapSalah.selectionOrder, status: rapSalah.status } : 'NOT FOUND');
    console.log('Arena RAP - Official Dias:', rapDias ? { id: rapDias.id, round: rapDias.assignedRound, order: rapDias.selectionOrder, status: rapDias.status } : 'NOT FOUND');

    // Check Arena Lots
    const lotsAlisson = officialAlisson ? await prisma.auctionLot.findMany({ where: { roomId: arenaRoomId, playerId: officialAlisson.id }, include: { round: true, bids: true } }) : [];
    const lotsSalah = officialSalah ? await prisma.auctionLot.findMany({ where: { roomId: arenaRoomId, playerId: officialSalah.id }, include: { round: true, bids: true } }) : [];
    const lotsDias = officialDias ? await prisma.auctionLot.findMany({ where: { roomId: arenaRoomId, playerId: officialDias.id }, include: { round: true, bids: true } }) : [];

    console.log(`Arena Lots - Official Alisson: ${lotsAlisson.length} lots`);
    console.log(`Arena Lots - Official Salah: ${lotsSalah.length} lots`);
    console.log(`Arena Lots - Official Dias: ${lotsDias.length} lots`);
    lotsDias.forEach((l) => console.log(`  Dias lot: id=${l.id}, round=${l.round.roundNumber}, order=${l.lotOrder}, status=${l.status}, bids=${l.bids.length}`));
  } finally {
    await prisma.$disconnect();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
