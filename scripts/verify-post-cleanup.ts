import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const CONTAMINATED_IDS = [
  'cmwrns7yv000imyzydp3dtt8p', 'cmwrns7z1000jmyzyb3pkbowe', 'cmwrns7z5000kmyzyns0hwxm2',
  'cmwrns7za000lmyzyqaucfcmx', 'cmwrns7ze000mmyzyrdffop28', 'cmwrns7zh000nmyzy6pio05sr',
  'cmwrns8yr002bmyzygiheul2n', 'cmwrns8yz002cmyzyhdphyyul', 'cmwrnyiuf000i11cdim4m6d4s',
  'cmwrnyiur000j11cdfl27kv8l', 'cmwrnyiuw000k11cd4e38x4dc', 'cmwrnyiuz000l11cdcte80msp',
  'cmwrnyiv4000m11cdk5kbt14e', 'cmwrnyiva000n11cd42zuotv8', 'cmwrnyivd000o11cdvc7mgod0',
  'cmwrnyivg000p11cdrynaojtq', 'cmwrnykh7003111cdfn772f4r', 'cmwrnykhd003211cdnew4ygcj',
  'cmwrnzeh9000ibas6qtxxi4gt', 'cmwrnzehl000jbas6qnjd42e4', 'cmwrnzehr000kbas6mwatgncw',
  'cmwrnzehy000lbas6duhxhenx', 'cmwrnzei5000mbas6dumkgvwx', 'cmwrnzeib000nbas651o7ykix',
  'cmwrnzeiq000obas61xklbhtw', 'cmwrnzeja000pbas6287imyee', 'cmwrnzgb40031bas6wmtl962p',
  'cmwrnzgbc0032bas6q7d2gjft'
];

const ARENA_ROOM_ID = 'cmwrsinn300042en7b741v4ir';

async function main() {
  console.log('--- POST-CLEANUP VERIFICATION ON fuboauc ---');

  // 1. Total Player Count
  const playerCount = await prisma.player.count();
  console.log(`1. Total Players in database: ${playerCount} (Expected: 220)`);
  if (playerCount !== 220) {
    throw new Error(`Unexpected player count: ${playerCount}`);
  }

  // 2. Contaminated IDs check
  const contaminatedRemaining = await prisma.player.count({
    where: { id: { in: CONTAMINATED_IDS } }
  });
  console.log(`2. Contaminated player IDs in database: ${contaminatedRemaining} (Expected: 0)`);
  if (contaminatedRemaining !== 0) {
    throw new Error(`Found contaminated players remaining: ${contaminatedRemaining}`);
  }

  // 3. Contaminated references check across relations
  const rapRefs = await prisma.roomAuctionPlayer.count({ where: { playerId: { in: CONTAMINATED_IDS } } });
  const lotRefs = await prisma.auctionLot.count({ where: { playerId: { in: CONTAMINATED_IDS } } });
  const squadRefs = await prisma.squad.count({ where: { playerId: { in: CONTAMINATED_IDS } } });
  const purchaseRefs = await prisma.playerPurchase.count({ where: { playerId: { in: CONTAMINATED_IDS } } });
  const eventRefs = await prisma.auctionEvent.count({ where: { playerId: { in: CONTAMINATED_IDS } } });

  console.log(`3. Reference counts to contaminated IDs across DB:`);
  console.log(`   - RoomAuctionPlayer: ${rapRefs} (Expected: 0)`);
  console.log(`   - AuctionLot: ${lotRefs} (Expected: 0)`);
  console.log(`   - Squad: ${squadRefs} (Expected: 0)`);
  console.log(`   - PlayerPurchase: ${purchaseRefs} (Expected: 0)`);
  console.log(`   - AuctionEvent: ${eventRefs} (Expected: 0)`);

  if (rapRefs + lotRefs + squadRefs + purchaseRefs + eventRefs !== 0) {
    throw new Error('Contaminated player references still exist!');
  }

  // 4. Arena Room Integrity
  const arenaRoom = await prisma.room.findUnique({
    where: { id: ARENA_ROOM_ID },
    include: {
      teams: true,
      members: true,
      purchases: true,
      auctionEvents: true,
    }
  });

  if (!arenaRoom) {
    throw new Error('Arena room cmwrsinn300042en7b741v4ir not found!');
  }

  const arenaBids = await prisma.bid.count({
    where: {
      lot: { roomId: ARENA_ROOM_ID }
    }
  });

  console.log(`4. Arena Room (${arenaRoom.code}) Integrity:`);
  console.log(`   - Room Code: ${arenaRoom.code} (Expected: 6UV8GT)`);
  console.log(`   - Status: ${arenaRoom.status} (Expected: AUCTION_ACTIVE)`);
  console.log(`   - Teams: ${arenaRoom.teams.length} (Expected: 4)`);
  console.log(`   - Memberships: ${arenaRoom.members.length} (Expected: 4)`);
  console.log(`   - Purchases: ${arenaRoom.purchases.length} (Expected: 2)`);
  console.log(`   - Bids: ${arenaBids} (Expected: 5)`);
  console.log(`   - Auction Events: ${arenaRoom.auctionEvents.length} (Expected: 244)`);

  if (
    arenaRoom.code !== '6UV8GT' ||
    arenaRoom.teams.length !== 4 ||
    arenaRoom.members.length !== 4 ||
    arenaRoom.purchases.length !== 2 ||
    arenaBids !== 5 ||
    arenaRoom.auctionEvents.length !== 244
  ) {
    throw new Error('Arena history validation failed!');
  }

  // 5. Lot 1 Remap Check
  const lot1 = await prisma.auctionLot.findUnique({
    where: { id: 'cmwrtdbg8004r2en7dkmxpsw9' },
    include: {
      player: true,
      bids: { orderBy: { amount: 'asc' } }
    }
  });

  if (!lot1) {
    throw new Error('Lot 1 not found in Arena!');
  }

  console.log(`5. Lot 1 Remapping Integrity:`);
  console.log(`   - Lot ID: ${lot1.id}`);
  console.log(`   - Player ID: ${lot1.playerId} (Expected: player_alisson_becker)`);
  console.log(`   - Player Name: ${lot1.player.name} (Expected: Alisson Becker)`);
  console.log(`   - Preserved Bids: ${lot1.bids.length} (Expected: 3 bids)`);
  lot1.bids.forEach((b, i) => {
    console.log(`     Bid ${i + 1}: $${b.amount}M by user ${b.userId}`);
  });

  if (lot1.playerId !== 'player_alisson_becker' || lot1.bids.length !== 3) {
    throw new Error('Lot 1 was not correctly remapped or bids were lost!');
  }

  console.log('\n>>> POST-CLEANUP DATABASE INTEGRITY 100% VERIFIED! <<<');
}

main()
  .catch((e) => {
    console.error('VERIFICATION ERROR:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
