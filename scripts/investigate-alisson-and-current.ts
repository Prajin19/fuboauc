import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('=== INVESTIGATING ALISSON BECKER & CURRENT POOL PLAYERS ===\n');

  // 1. Alisson Becker
  const alisson = await prisma.player.findFirst({
    where: { name: { contains: 'Alisson', mode: 'insensitive' } },
  });

  if (alisson) {
    console.log(`Alisson Player ID: ${alisson.id}`);
    const alissonLots = await prisma.auctionLot.findMany({
      where: { playerId: alisson.id },
      include: {
        round: true,
        bids: {
          include: {
            team: true,
            user: true,
          },
          orderBy: { timestamp: 'asc' },
        },
      },
    });

    console.log(`Alisson Lots (${alissonLots.length}):`);
    for (const lot of alissonLots) {
      console.log(`  Room: ${lot.roomId}, Round: ${lot.round.roundNumber}, Lot #${lot.lotOrder} (ID: ${lot.id})`);
      console.log(`    Status: ${lot.status}, Base: $${lot.basePrice}M, Current: $${lot.currentPrice}M, SoldTo: ${lot.soldToTeamId ?? 'null'}, SoldPrice: ${lot.soldPrice ?? 'null'}`);
      console.log(`    TimerEndsAt: ${lot.timerEndsAt?.toISOString() ?? 'null'}, Reintroduced: ${lot.isReintroduced}`);
      console.log(`    Bids (${lot.bids.length}):`);
      for (const b of lot.bids) {
        console.log(`      [${b.timestamp.toISOString()}] Bid ID: ${b.id}, Team: ${b.team.name}, User: ${b.user.username}, Amount: $${b.amount}M`);
      }
    }

    const alissonEvents = await prisma.auctionEvent.findMany({
      where: { playerId: alisson.id },
      orderBy: { timestamp: 'asc' },
    });
    console.log(`Alisson Events (${alissonEvents.length}):`);
    for (const ev of alissonEvents) {
      console.log(`  [${ev.timestamp.toISOString()}] Room: ${ev.roomId}, Type: ${ev.type}, Amount: ${ev.amount}, TeamId: ${ev.teamId ?? 'null'}, Details: ${JSON.stringify(ev.details)}`);
    }

    const alissonPool = await prisma.roomAuctionPlayer.findMany({
      where: { playerId: alisson.id },
    });
    console.log(`Alisson Pool records (${alissonPool.length}):`);
    for (const p of alissonPool) {
      console.log(`  Room: ${p.roomId}, Status: ${p.status}, assignedRound: ${p.assignedRound}, selectionOrder: ${p.selectionOrder}, isEligibleForReintro: ${p.isEligibleForReintroduction}`);
    }
  }

  // 2. RoomAuctionPlayers with status 'CURRENT'
  console.log('\n--- ROOM AUCTION PLAYERS WITH STATUS CURRENT ---');
  const currentPoolPlayers = await prisma.roomAuctionPlayer.findMany({
    where: {
      room: { code: '6UV8GT' },
      status: 'CURRENT',
    },
    include: {
      player: true,
    },
  });

  console.log(`Count of CURRENT pool players: ${currentPoolPlayers.length}`);
  for (const cp of currentPoolPlayers) {
    console.log(`  Player: ${cp.player.name} (ID: ${cp.playerId})`);
    console.log(`    selectionOrder: ${cp.selectionOrder}, assignedRound: ${cp.assignedRound}`);
    console.log(`    basePriceSnapshot: $${cp.basePriceSnapshot}M, isEligibleForReintroduction: ${cp.isEligibleForReintroduction}`);
    console.log(`    createdAt: ${cp.createdAt.toISOString()}, updatedAt: ${cp.updatedAt.toISOString()}`);

    // Check this player's lots in 6UV8GT
    const lots = await prisma.auctionLot.findMany({
      where: { roomId: cp.roomId, playerId: cp.playerId },
      include: { round: true },
      orderBy: { round: { roundNumber: 'asc' } },
    });
    console.log(`    Lots (${lots.length}):`);
    for (const l of lots) {
      console.log(`      Round ${l.round.roundNumber}, Lot #${l.lotOrder}: status=${l.status}, base=$${l.basePrice}M, current=$${l.currentPrice}M, soldTo=${l.soldToTeamId ?? 'null'}`);
    }
  }

  // 3. Check Purchases and Squad in Room 6UV8GT
  console.log('\n--- PURCHASES & SQUAD IN ROOM 6UV8GT ---');
  const purchases = await prisma.playerPurchase.findMany({
    where: { room: { code: '6UV8GT' } },
    include: { player: true, team: true },
  });
  console.log(`Total Purchases: ${purchases.length}`);
  for (const pur of purchases) {
    console.log(`  Purchase ID: ${pur.id}, Player: ${pur.player.name}, Team: ${pur.team.name}, Price: $${pur.price}M, Round: ${pur.roundNumber}, Date: ${pur.purchasedAt.toISOString()}`);
  }

  const squads = await prisma.squad.findMany({
    where: { team: { room: { code: '6UV8GT' } } },
    include: { player: true, team: true },
  });
  console.log(`Total Squad entries: ${squads.length}`);
  for (const sq of squads) {
    console.log(`  Squad ID: ${sq.id}, Player: ${sq.player.name}, Team: ${sq.team.name}, PurchasePrice: $${sq.purchasePrice}M, Via: ${sq.acquiredVia}`);
  }
}

main()
  .catch((e) => {
    console.error('Error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
