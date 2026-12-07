import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('=== STARTING READ-ONLY AUDIT FOR ROOM 6UV8GT ===\n');

  // 1. Verify Database
  const dbResult = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database();');
  const currentDb = dbResult[0]?.current_database;
  console.log(`Connected Database: ${currentDb}`);
  if (currentDb !== 'fuboauc') {
    throw new Error(`Expected fuboauc but connected to ${currentDb}`);
  }

  // 2. Fetch Room & Auction
  const room = await prisma.room.findUnique({
    where: { code: '6UV8GT' },
    include: {
      settings: true,
      auction: true,
      tradingWindow: true,
      teams: {
        include: {
          squad: true,
          purchases: true,
        },
      },
      members: true,
    },
  });

  if (!room) {
    throw new Error('Room 6UV8GT not found in fuboauc');
  }

  console.log('\n--- ROOM & AUCTION STATUS ---');
  console.log(`Room ID: ${room.id}`);
  console.log(`Room Code: ${room.code}`);
  console.log(`Room Name: ${room.name}`);
  console.log(`Room Status: ${room.status}`);
  console.log(`Room Current Round: ${room.currentRound}`);
  console.log(`Room CreatedAt: ${room.createdAt.toISOString()}`);
  console.log(`Room UpdatedAt: ${room.updatedAt.toISOString()}`);

  if (room.auction) {
    console.log(`Auction ID: ${room.auction.id}`);
    console.log(`Auction Status: ${room.auction.status}`);
    console.log(`Auction Current Round: ${room.auction.currentRoundNumber}`);
    console.log(`Auction Current Lot ID: ${room.auction.currentLotId}`);
    console.log(`Auction Current Lot Order: ${room.auction.currentLotOrder}`);
    console.log(`Auction Timer Ends At: ${room.auction.timerEndsAt?.toISOString() ?? 'null'}`);
    console.log(`Auction Is Paused: ${room.auction.isPaused}`);
    console.log(`Auction Version: ${room.auction.version}`);
    console.log(`Auction UpdatedAt: ${room.auction.updatedAt.toISOString()}`);
  } else {
    console.log('NO AUCTION RECORD FOUND');
  }

  if (room.settings) {
    console.log(`Settings: initialPurse=${room.settings.initialPurse}, squadSize=${room.settings.squadSize}, playersPerRound=${room.settings.playersPerRound}, allowUnsoldReturn=${room.settings.allowUnsoldReturn}, tradingDurationMinutes=${room.settings.tradingDurationMinutes}`);
  }

  console.log(`Teams (${room.teams.length}):`);
  for (const t of room.teams) {
    console.log(`  Team ${t.name} (ID: ${t.id}): purse=${t.purse}, initialPurse=${t.initialPurse}, squad=${t.squad.length}, purchases=${t.purchases.length}`);
  }

  // 3. Trading Window
  console.log('\n--- TRADING WINDOW ---');
  if (room.tradingWindow) {
    console.log(`TradingWindow ID: ${room.tradingWindow.id}`);
    console.log(`Status: ${room.tradingWindow.status}`);
    console.log(`Duration (min): ${room.tradingWindow.durationMinutes}`);
    console.log(`OpenedAt: ${room.tradingWindow.openedAt?.toISOString() ?? 'null'}`);
    console.log(`ClosesAt: ${room.tradingWindow.closesAt?.toISOString() ?? 'null'}`);
    console.log(`PausedAt: ${room.tradingWindow.pausedAt?.toISOString() ?? 'null'}`);
    console.log(`RemainingSeconds: ${room.tradingWindow.remainingSeconds}`);
    console.log(`Version: ${room.tradingWindow.version}`);
    console.log(`UpdatedAt: ${room.tradingWindow.updatedAt.toISOString()}`);
  } else {
    console.log('No TradingWindow record exists for this room.');
  }

  // 4. All Auction Rounds and Lots
  console.log('\n--- ALL AUCTION ROUNDS AND LOTS ---');
  const rounds = await prisma.auctionRound.findMany({
    where: { roomId: room.id },
    orderBy: { roundNumber: 'asc' },
    include: {
      lots: {
        orderBy: { lotOrder: 'asc' },
        include: {
          player: true,
          currentWinningTeam: true,
          bids: {
            orderBy: { timestamp: 'asc' },
          },
        },
      },
    },
  });

  console.log(`Total Rounds in DB: ${rounds.length}`);

  let totalLotsAllRounds = 0;
  const statusCountsAll: Record<string, number> = {};

  for (const r of rounds) {
    totalLotsAllRounds += r.lots.length;
    const roundStatusCounts: Record<string, number> = {};
    for (const lot of r.lots) {
      roundStatusCounts[lot.status] = (roundStatusCounts[lot.status] || 0) + 1;
      statusCountsAll[lot.status] = (statusCountsAll[lot.status] || 0) + 1;
    }

    console.log(`\nRound ${r.roundNumber} (ID: ${r.id}) - Status: ${r.status} - Total Lots: ${r.lots.length} - Counts: ${JSON.stringify(roundStatusCounts)}`);
    // Print each lot summary
    for (const lot of r.lots) {
      console.log(`  Lot #${lot.lotOrder} (ID: ${lot.id}) [${lot.status}] Player: ${lot.player.name} (${lot.player.primaryPosition}, Rating ${lot.player.overallRating}) - Base: $${lot.basePrice}M, Current: $${lot.currentPrice}M, SoldPrice: ${lot.soldPrice ?? 'null'}, SoldTo: ${lot.soldToTeamId ?? 'null'}, Bids: ${lot.bids.length}, Reintro: ${lot.isReintroduced}, TimerEnd: ${lot.timerEndsAt?.toISOString() ?? 'null'}`);
    }
  }

  console.log(`\nTotal Lots across all rounds: ${totalLotsAllRounds}`);
  console.log(`Overall Lot Status Breakdown: ${JSON.stringify(statusCountsAll)}`);

  // 5. Non-Finalized Lots (Not SOLD and Not UNSOLD)
  console.log('\n--- NON-FINALIZED LOTS (status != SOLD and status != UNSOLD) ---');
  const nonFinalizedLots = await prisma.auctionLot.findMany({
    where: {
      roomId: room.id,
      status: { notIn: ['SOLD', 'UNSOLD'] },
    },
    include: {
      round: true,
      player: true,
      bids: true,
    },
    orderBy: [{ round: { roundNumber: 'asc' } }, { lotOrder: 'asc' }],
  });

  console.log(`Found ${nonFinalizedLots.length} non-finalized lot(s):`);
  for (const nfl of nonFinalizedLots) {
    console.log(`  Round ${nfl.round.roundNumber}, Lot #${nfl.lotOrder} (ID: ${nfl.id}): Player: ${nfl.player.name}, Status: ${nfl.status}, Bids: ${nfl.bids.length}, TimerEnd: ${nfl.timerEndsAt?.toISOString() ?? 'null'}`);
  }

  // 6. Lautaro Martínez Deep Dive
  console.log('\n--- LAUTARO MARTÍNEZ DEEP DIVE ---');
  const lautaro = await prisma.player.findFirst({
    where: { name: { contains: 'Lautaro', mode: 'insensitive' } },
  });

  if (lautaro) {
    console.log(`Lautaro Player ID: ${lautaro.id}`);
    console.log(`Name: ${lautaro.name}, Pos: ${lautaro.primaryPosition}, Rating: ${lautaro.overallRating}, BasePrice: $${lautaro.basePrice}M`);

    const lautaroLots = await prisma.auctionLot.findMany({
      where: { roomId: room.id, playerId: lautaro.id },
      include: {
        round: true,
        bids: true,
      },
      orderBy: { round: { roundNumber: 'asc' } },
    });

    console.log(`Lautaro Lots in Room 6UV8GT (${lautaroLots.length}):`);
    for (const ll of lautaroLots) {
      console.log(`  Round ${ll.round.roundNumber} (Round Status: ${ll.round.status}), Lot #${ll.lotOrder} (ID: ${ll.id}): Status: ${ll.status}, Base: $${ll.basePrice}M, Current: $${ll.currentPrice}M, SoldTo: ${ll.soldToTeamId ?? 'null'}, SoldPrice: ${ll.soldPrice ?? 'null'}, Bids: ${ll.bids.length}, Reintro: ${ll.isReintroduced}, TimerEnd: ${ll.timerEndsAt?.toISOString() ?? 'null'}`);
    }

    const lautaroEvents = await prisma.auctionEvent.findMany({
      where: { roomId: room.id, playerId: lautaro.id },
      orderBy: { timestamp: 'asc' },
    });

    console.log(`Lautaro AuctionEvents (${lautaroEvents.length}):`);
    for (const le of lautaroEvents) {
      console.log(`  [${le.timestamp.toISOString()}] Type: ${le.type}, Amount: ${le.amount}, TeamId: ${le.teamId ?? 'null'}, Details: ${JSON.stringify(le.details)}`);
    }

    const lautaroPool = await prisma.roomAuctionPlayer.findUnique({
      where: { roomId_playerId: { roomId: room.id, playerId: lautaro.id } },
    });
    console.log(`Lautaro RoomAuctionPlayer entry: ${JSON.stringify(lautaroPool)}`);
  } else {
    console.log('Lautaro Martínez player record NOT found in database!');
  }

  // 7. Last 35 AuctionEvents for Room 6UV8GT
  console.log('\n--- LAST 35 AUCTION EVENTS FOR ROOM 6UV8GT ---');
  const recentEvents = await prisma.auctionEvent.findMany({
    where: { roomId: room.id },
    orderBy: { timestamp: 'desc' },
    take: 35,
    include: {
      auction: true,
    },
  });

  recentEvents.reverse(); // chronological order
  for (const ev of recentEvents) {
    console.log(`  [${ev.timestamp.toISOString()}] ID: ${ev.id} - Type: ${ev.type} - PlayerId: ${ev.playerId ?? 'null'} - TeamId: ${ev.teamId ?? 'null'} - Amount: ${ev.amount ?? 'null'} - Details: ${JSON.stringify(ev.details)}`);
  }

  // 8. RoomAuctionPlayers Breakdown
  console.log('\n--- ROOM AUCTION PLAYERS BREAKDOWN ---');
  const poolEntries = await prisma.roomAuctionPlayer.findMany({
    where: { roomId: room.id },
    include: { player: true },
    orderBy: { selectionOrder: 'asc' },
  });

  const poolCounts: Record<string, number> = {};
  for (const pe of poolEntries) {
    poolCounts[pe.status] = (poolCounts[pe.status] || 0) + 1;
  }
  console.log(`Total RoomAuctionPlayers: ${poolEntries.length}`);
  console.log(`Breakdown by Status: ${JSON.stringify(poolCounts)}`);

  console.log('\n=== AUDIT COMPLETE ===');
}

main()
  .catch((e) => {
    console.error('Audit failed with error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
