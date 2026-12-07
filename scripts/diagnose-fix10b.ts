import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const dbCheck = await prisma.$queryRaw<Array<{ current_database: string }>>`SELECT current_database()`;
  console.log('=== DATABASE:', dbCheck[0].current_database, '===');

  const rooms = await prisma.room.findMany({
    include: {
      admin: { select: { id: true, username: true, email: true } },
      auction: true,
      auctionRounds: { orderBy: { roundNumber: 'asc' } },
      settings: true,
      teams: { select: { id: true, name: true, captain: { select: { username: true } } } },
    },
  });

  console.log(`\nFound ${rooms.length} room(s) in database:`);
  for (const r of rooms) {
    console.log(`\n--------------------------------------------------`);
    console.log(`Room Code: ${r.code}`);
    console.log(`Room ID: ${r.id}`);
    console.log(`Room Name: ${r.name}`);
    console.log(`Room Status: ${r.status}`);
    console.log(`Admin: ${r.admin?.username} (${r.adminId})`);
    console.log(`Auction Status: ${r.auction?.status}`);
    console.log(`Auction Current Round: ${r.auction?.currentRoundNumber}`);
    console.log(`Auction Current Lot ID: ${r.auction?.currentLotId}`);
    console.log(`Auction Timer Ends At: ${r.auction?.timerEndsAt}`);
    console.log(`Total Rounds in DB: ${r.auctionRounds.length}`);

    const lots = await prisma.auctionLot.groupBy({
      by: ['status'],
      where: { roomId: r.id },
      _count: { id: true },
    });
    console.log(`Lots by status:`, lots);

    const purchases = await prisma.playerPurchase.findMany({
      where: { roomId: r.id },
      select: { playerId: true, price: true, team: { select: { name: true } }, player: { select: { name: true } } },
    });
    console.log(`Purchased players (${purchases.length}):`, purchases.map(p => `${p.player.name} -> ${p.team.name} ($${p.price}M)`));

    const purchasedIds = purchases.map(p => p.playerId);
    const eligibleUnsold = await prisma.roomAuctionPlayer.findMany({
      where: {
        roomId: r.id,
        status: { in: ['UNSOLD', 'CURRENT'] },
        isEligibleForReintroduction: true,
        playerId: { notIn: purchasedIds },
      },
      select: { playerId: true, player: { select: { name: true } } },
    });
    console.log(`Eligible unsold players count: ${eligibleUnsold.length}`);

    // Check last 5 auction events
    const events = await prisma.auctionEvent.findMany({
      where: { roomId: r.id },
      orderBy: { timestamp: 'desc' },
      take: 5,
    });
    console.log(`Last 5 auction events:`);
    for (const e of events) {
      console.log(`  - [${e.timestamp.toISOString()}] ${e.type} (details: ${JSON.stringify(e.details)})`);
    }
  }

  // Check recent sessions / users
  const recentUsers = await prisma.user.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: { id: true, username: true, email: true, createdAt: true },
  });
  console.log('\nRecent users in DB:');
  for (const u of recentUsers) {
    console.log(`- ${u.username} (${u.email}, ID: ${u.id})`);
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
