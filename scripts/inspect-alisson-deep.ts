import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('=== DEEP INSPECTION: ALISSON BECKER LOT & BIDS ===\n');

  // Verify DB
  const dbRes = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database();');
  console.log(`Database: ${dbRes[0]?.current_database}`);

  const lotId = 'cmwrtdbg8004r2en7dkmxpsw9';

  // 1. Lot Details
  const lot = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    include: {
      player: true,
      round: true,
      room: {
        include: {
          settings: true,
          auction: true,
        },
      },
      currentWinningTeam: true,
    },
  });

  if (!lot) throw new Error('Lot not found');
  console.log('--- LOT RECORD ---');
  console.log(`Lot ID: ${lot.id}`);
  console.log(`Room ID: ${lot.roomId}, Room Code: ${lot.room.code}`);
  console.log(`Round Number: ${lot.round.roundNumber}, Lot Order: ${lot.lotOrder}`);
  console.log(`Player: ${lot.player.name} (ID: ${lot.playerId}, Pos: ${lot.player.primaryPosition}, Rating: ${lot.player.overallRating})`);
  console.log(`Status: ${lot.status}`);
  console.log(`Base Price: $${lot.basePrice}M, Current Price: $${lot.currentPrice}M`);
  console.log(`Current Winning Team: ${lot.currentWinningTeam?.name ?? 'null'} (ID: ${lot.currentWinningTeamId ?? 'null'})`);
  console.log(`Sold To Team ID: ${lot.soldToTeamId ?? 'null'}, Sold Price: ${lot.soldPrice ?? 'null'}`);
  console.log(`Timer Ends At: ${lot.timerEndsAt?.toISOString() ?? 'null'}`);
  console.log(`Version: ${lot.version}, Is Reintroduced: ${lot.isReintroduced}`);

  // 2. All Bids for this lot
  console.log('\n--- BIDS FOR THIS LOT ---');
  const bids = await prisma.bid.findMany({
    where: { lotId },
    include: {
      team: {
        include: {
          captain: true,
          members: {
            include: { user: true },
          },
        },
      },
      user: true,
    },
    orderBy: { timestamp: 'asc' },
  });

  console.log(`Total Bids: ${bids.length}`);
  for (let idx = 0; idx < bids.length; idx++) {
    const b = bids[idx];
    console.log(`\nBid #${idx + 1}:`);
    console.log(`  Bid ID: ${b.id}`);
    console.log(`  Timestamp: ${b.timestamp.toISOString()}`);
    console.log(`  Amount: $${b.amount}M`);
    console.log(`  Team: ${b.team.name} (ID: ${b.teamId}, Purse: $${b.team.purse}M, InitialPurse: $${b.team.initialPurse}M)`);
    console.log(`  User: ${b.user.username} (ID: ${b.userId}, Email: ${b.user.email}, Role: ${b.user.role})`);
    const isMember = b.team.members.some((m: { userId: string }) => m.userId === b.userId);
    const isCaptain = b.team.captainId === b.userId;
    console.log(`  User Membership in Team: isMember=${isMember}, isCaptain=${isCaptain}`);
  }

  // 3. Auction Events for this lot and player
  console.log('\n--- AUCTION EVENTS FOR THIS LOT ---');
  const events = await prisma.auctionEvent.findMany({
    where: {
      roomId: lot.roomId,
      OR: [
        { playerId: lot.playerId },
        { details: { path: ['lotId'], equals: lotId } },
      ],
    },
    orderBy: { timestamp: 'asc' },
  });

  console.log(`Total Events: ${events.length}`);
  for (const ev of events) {
    console.log(`  [${ev.timestamp.toISOString()}] ID: ${ev.id} - Type: ${ev.type} - Amount: ${ev.amount ?? 'null'} - TeamId: ${ev.teamId ?? 'null'} - UserId: ${ev.userId ?? 'null'} - Details: ${JSON.stringify(ev.details)}`);
  }

  // 4. Team Purse Transactions for all teams in Room 6UV8GT
  console.log('\n--- TEAM PURSE TRANSACTIONS IN ROOM 6UV8GT ---');
  const purseTx = await prisma.teamPurseTransaction.findMany({
    where: { roomId: lot.roomId },
    include: { team: true },
    orderBy: { createdAt: 'asc' },
  });
  console.log(`Total Purse Transactions: ${purseTx.length}`);
  for (const tx of purseTx) {
    console.log(`  [${tx.createdAt.toISOString()}] Team: ${tx.team.name}, Amount: ${tx.amount}, BalanceAfter: ${tx.balanceAfter}, Reason: ${tx.reason}, RefId: ${tx.referenceId}`);
  }

  // 5. RoomAuctionPlayer record for Alisson
  console.log('\n--- ROOM AUCTION PLAYER RECORD ---');
  const rap = await prisma.roomAuctionPlayer.findUnique({
    where: { roomId_playerId: { roomId: lot.roomId, playerId: lot.playerId } },
  });
  console.log(`RoomAuctionPlayer: ${JSON.stringify(rap)}`);

  // 6. Madrid Team Status & Squad
  console.log('\n--- MADRID TEAM INSPECTION ---');
  const madridTeam = await prisma.team.findFirst({
    where: { roomId: lot.roomId, name: 'Madrid' },
    include: {
      members: { include: { user: true } },
      squad: { include: { player: true } },
      purchases: { include: { player: true } },
      bids: { include: { lot: true } },
    },
  });
  if (madridTeam) {
    console.log(`Madrid Team ID: ${madridTeam.id}`);
    console.log(`Purse: $${madridTeam.purse}M, InitialPurse: $${madridTeam.initialPurse}M`);
    console.log(`Captain ID: ${madridTeam.captainId}`);
    console.log(`Members (${madridTeam.members.length}):`);
    for (const m of madridTeam.members) {
      console.log(`  User: ${m.user.username} (ID: ${m.userId}), Role: ${m.role}`);
    }
    console.log(`Squad (${madridTeam.squad.length}):`);
    for (const s of madridTeam.squad) {
      console.log(`  Player: ${s.player.name}, Price: $${s.purchasePrice}M, Via: ${s.acquiredVia}`);
    }
    console.log(`Purchases (${madridTeam.purchases.length}):`);
    for (const p of madridTeam.purchases) {
      console.log(`  Player: ${p.player.name}, Price: $${p.price}M, Round: ${p.roundNumber}`);
    }
    console.log(`All Bids placed by Madrid in Room (${madridTeam.bids.length}):`);
    for (const b of madridTeam.bids) {
      console.log(`  [${b.timestamp.toISOString()}] LotId: ${b.lotId}, Amount: $${b.amount}M`);
    }
  }

  // 7. Check if Alisson is in any Squad or Purchase in this Room or any Room
  console.log('\n--- ALISSON BECKER GLOBAL SQUADS & PURCHASES ---');
  const globalSquad = await prisma.squad.findMany({
    where: { playerId: lot.playerId },
    include: { team: { include: { room: true } } },
  });
  console.log(`Global Squad Entries for Alisson: ${globalSquad.length}`);
  for (const gs of globalSquad) {
    console.log(`  Squad ID: ${gs.id}, Room: ${gs.team.room.code}, Team: ${gs.team.name}, Price: $${gs.purchasePrice}M`);
  }

  const globalPurchases = await prisma.playerPurchase.findMany({
    where: { playerId: lot.playerId },
    include: { team: { include: { room: true } } },
  });
  console.log(`Global Purchases for Alisson: ${globalPurchases.length}`);
  for (const gp of globalPurchases) {
    console.log(`  Purchase ID: ${gp.id}, Room: ${gp.team.room.code}, Team: ${gp.team.name}, Price: $${gp.price}M`);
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
