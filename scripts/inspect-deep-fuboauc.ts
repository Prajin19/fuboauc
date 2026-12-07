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

async function inspectDeep() {
  const prisma = new PrismaClient({
    datasources: { db: { url: getDevDatabaseUrl() } },
  });

  try {
    const arenaRoomId = 'cmwrsinn300042en7b741v4ir';

    // 1. All AuctionEvents in Arena
    const arenaEvents = await prisma.auctionEvent.findMany({
      where: { roomId: arenaRoomId },
      orderBy: { timestamp: 'asc' },
    });
    console.log(`[DEEP] Total AuctionEvents in Arena: ${arenaEvents.length}`);

    // Check which events in Arena have playerId
    const arenaEventsWithPlayer = arenaEvents.filter((e) => e.playerId);
    console.log(`[DEEP] Arena events with playerId: ${arenaEventsWithPlayer.length}`);
    for (const e of arenaEventsWithPlayer) {
      const player = await prisma.player.findUnique({ where: { id: e.playerId! } });
      console.log(`  Event ${e.id} | Type: ${e.type} | Player: ${player?.name} (${e.playerId}) | Amount: ${e.amount}`);
    }

    // 2. All AuctionEvents across the ENTIRE DB referencing ANY of the 28 contaminated players
    const assessmentData = JSON.parse(fs.readFileSync('dev-db-cleanup-assessment.json', 'utf8'));
    const contamPlayerIds: string[] = assessmentData.contaminatedPlayers.map((p: any) => p.id);

    const allContamEvents = await prisma.auctionEvent.findMany({
      where: { playerId: { in: contamPlayerIds } },
      include: { room: { select: { id: true, code: true, name: true } } },
    });
    console.log(`\n[DEEP] Total AuctionEvents in DB with contaminated playerId: ${allContamEvents.length}`);
    const eventsByRoom = new Map<string, any[]>();
    for (const e of allContamEvents) {
      const rKey = `${e.room.name} (${e.room.code}) [${e.roomId}]`;
      if (!eventsByRoom.has(rKey)) eventsByRoom.set(rKey, []);
      eventsByRoom.get(rKey)!.push(e);
    }
    eventsByRoom.forEach((evts, rKey) => {
      console.log(`  Room: ${rKey} -> ${evts.length} events`);
      if (rKey.includes('Arena')) {
        evts.forEach((ev: any) => console.log(`    - ID: ${ev.id}, Type: ${ev.type}, PlayerId: ${ev.playerId}, Amount: ${ev.amount}, Details: ${JSON.stringify(ev.details)}`));
      }
    });

    // 3. Inspect every AuctionLot in Arena referencing contaminated players
    const arenaLots = await prisma.auctionLot.findMany({
      where: { roomId: arenaRoomId },
      include: {
        player: true,
        round: true,
        bids: { include: { user: true, team: true } },
      },
      orderBy: [{ round: { roundNumber: 'asc' } }, { lotOrder: 'asc' }],
    });
    console.log(`\n[DEEP] Total AuctionLots in Arena: ${arenaLots.length}`);
    const arenaContamLots = arenaLots.filter((l) => contamPlayerIds.includes(l.playerId));
    console.log(`[DEEP] Contaminated AuctionLots in Arena: ${arenaContamLots.length}`);
    for (const l of arenaContamLots) {
      console.log(`  Lot ID: ${l.id} | Round: ${l.round.roundNumber} | LotOrder: ${l.lotOrder} | Status: ${l.status} | Base: ${l.basePrice} | CurPrice: ${l.currentPrice} | Player: ${l.player.name} (${l.playerId}) | Bids: ${l.bids.length}`);
      l.bids.forEach((b) => console.log(`    Bid: ${b.amount} by ${b.user.username} (Team: ${b.team.name})`));
    }

    // 4. Inspect every RoomAuctionPlayer in Arena
    const arenaRap = await prisma.roomAuctionPlayer.findMany({
      where: { roomId: arenaRoomId },
      include: { player: true },
      orderBy: [{ assignedRound: 'asc' }, { selectionOrder: 'asc' }],
    });
    console.log(`\n[DEEP] Total RoomAuctionPlayer records in Arena: ${arenaRap.length}`);
    const arenaContamRap = arenaRap.filter((rap) => contamPlayerIds.includes(rap.playerId));
    console.log(`[DEEP] Contaminated RoomAuctionPlayer records in Arena: ${arenaContamRap.length}`);
    for (const rap of arenaContamRap) {
      console.log(`  RAP ID: ${rap.id} | Round: ${rap.assignedRound} | SelectionOrder: ${rap.selectionOrder} | Status: ${rap.status} | BaseSnapshot: ${rap.basePriceSnapshot} | Player: ${rap.player.name} (${rap.playerId})`);
    }

    // Check if official versions of these players exist in Arena RAP
    const officialNames = ['Alisson Becker', 'Mohamed Salah', 'Ruben Dias'];
    for (const name of officialNames) {
      const officialP = await prisma.player.findFirst({
        where: { name, NOT: { id: { in: contamPlayerIds } } },
      });
      if (officialP) {
        const inRap = arenaRap.find((r) => r.playerId === officialP.id);
        const inLots = arenaLots.find((l) => l.playerId === officialP.id);
        console.log(`  Official ${name} (${officialP.id}): In Arena RAP? ${!!inRap} | In Arena Lots? ${!!inLots}`);
      }
    }

    // 5. Inspect the 12 ephemeral test rooms + 3 other test rooms
    const allRooms = await prisma.room.findMany({
      where: { id: { not: arenaRoomId } },
      include: {
        admin: true,
        members: { include: { user: true } },
        teams: {
          include: {
            captain: true,
            members: { include: { user: true } },
            squad: { include: { player: true } },
            purchases: { include: { player: true } },
          },
        },
        auction: { include: { events: true } },
        auctionRounds: { include: { lots: { include: { bids: true } } } },
        auctionPlayers: true,
        messages: { include: { user: true } },
        tradeOffers: true,
        tournaments: { include: { matches: true } },
        finalLineups: { include: { players: true } },
      },
    });

    console.log(`\n=== INSPECTION OF ALL 15 NON-ARENA ROOMS ===`);
    for (const r of allRooms) {
      const adminEmail = r.admin.email;
      const memberEmails = r.members.map((m) => m.user.email);
      const teamNames = r.teams.map((t) => t.name);
      const totalBids = r.auctionRounds.reduce((acc, ar) => acc + ar.lots.reduce((a, l) => a + l.bids.length, 0), 0);
      const totalPurchases = r.teams.reduce((acc, t) => acc + t.purchases.length, 0);
      const totalSquad = r.teams.reduce((acc, t) => acc + t.squad.length, 0);

      console.log(`\nRoom: ${r.name} (${r.code}) [${r.id}]`);
      console.log(`  Admin: ${adminEmail} | Status: ${r.status} | CreatedAt: ${r.createdAt.toISOString()}`);
      console.log(`  Members (${r.members.length}): ${memberEmails.join(', ')}`);
      console.log(`  Teams (${r.teams.length}): ${teamNames.join(', ')}`);
      console.log(`  AuctionRounds: ${r.auctionRounds.length} | Lots: ${r.auctionRounds.reduce((acc, ar) => acc + ar.lots.length, 0)} | Bids: ${totalBids}`);
      console.log(`  Purchases: ${totalPurchases} | Squad entries: ${totalSquad}`);
      console.log(`  Pool Players: ${r.auctionPlayers.length} | Messages: ${r.messages.length} | Trades: ${r.tradeOffers.length} | Tournaments: ${r.tournaments.length}`);

      // Verify whether ANY user involved is genuine or looks non-test
      const isTestAdmin = adminEmail.includes('test') || adminEmail.includes('arena.com') || adminEmail.includes('scout_admin') || adminEmail.includes('reconn_admin') || adminEmail.includes('temp_leave');
      const allTestMembers = memberEmails.every((e) => e.includes('test') || e.includes('arena.com') || e.includes('scout_') || e.includes('reconn_') || e.includes('temp_leave'));
      console.log(`  Verification: Admin is test? ${isTestAdmin} | All members test? ${allTestMembers}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

inspectDeep().catch((err) => {
  console.error(err);
  process.exit(1);
});
