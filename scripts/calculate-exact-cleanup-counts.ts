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

    // 1. Total rooms in DB
    const allRooms = await prisma.room.findMany();
    console.log(`Total Rooms in fuboauc: ${allRooms.length}`);

    // The 12 ephemeral test rooms that reference contaminated players
    const testRoomIds = [
      'cmwsrf25y000t43i37h0pl83x',
      'cmwsregbk000nwqggkwo0tl43',
      'cmwsr5u5z000n14eqez4wm2jv',
      'cmwsr59yr000nordt44ykjnb1',
      'cmwsr4i6i000x13qaf42iepq5',
      'cmwsr3pp4000r5rv6qpq7wn9q',
      'cmwsr2fco000pvmxtnvqqmkii',
      'cmws6x6bl000wgotne0enowxz',
      'cmws6vrjm000krpihnugnz7oc',
      'cmws6skeg000ealduvbnp1rxq',
      'cmws6qyua000evxxdt6ud5f1x',
      'cmws6pyu4000eblpnpbz191n0',
    ];

    // Other 3 empty test rooms
    const otherEmptyTestRoomIds = [
      'cmws6x9mw003ogotnf6qn6fp1',
      'cmws6vv9x003crpihck0dgb67',
      'cmws6op1n000ewna9222l0pk4',
    ];

    console.log(`Test rooms to delete: ${testRoomIds.length}`);

    // 2. Count child records in the 12 test rooms:
    const testRounds = await prisma.auctionRound.count({ where: { roomId: { in: testRoomIds } } });
    const testLots = await prisma.auctionLot.count({ where: { roomId: { in: testRoomIds } } });
    const testBids = await prisma.bid.count({ where: { lot: { roomId: { in: testRoomIds } } } });
    const testPurchases = await prisma.playerPurchase.count({ where: { roomId: { in: testRoomIds } } });
    const testSquads = await prisma.squad.count({ where: { team: { roomId: { in: testRoomIds } } } });
    const testRAP = await prisma.roomAuctionPlayer.count({ where: { roomId: { in: testRoomIds } } });
    const testEvents = await prisma.auctionEvent.count({ where: { roomId: { in: testRoomIds } } });
    const testTeams = await prisma.team.count({ where: { roomId: { in: testRoomIds } } });
    const testMembers = await prisma.roomMembership.count({ where: { roomId: { in: testRoomIds } } });
    const testSettings = await prisma.roomSettings.count({ where: { roomId: { in: testRoomIds } } });
    const testAuctions = await prisma.auction.count({ where: { roomId: { in: testRoomIds } } });

    console.log('\n=== CHILD RECORDS IN 12 TEST ROOMS ===');
    console.log(`- Auction: ${testAuctions}`);
    console.log(`- RoomSettings: ${testSettings}`);
    console.log(`- RoomMembership: ${testMembers}`);
    console.log(`- Team: ${testTeams}`);
    console.log(`- AuctionRound: ${testRounds}`);
    console.log(`- AuctionLot: ${testLots}`);
    console.log(`- Bid: ${testBids}`);
    console.log(`- PlayerPurchase: ${testPurchases}`);
    console.log(`- Squad: ${testSquads}`);
    console.log(`- RoomAuctionPlayer: ${testRAP}`);
    console.log(`- AuctionEvent: ${testEvents}`);

    // 3. In Arena (cmwrsinn300042en7b741v4ir):
    // Remapping:
    // Lot 1 (Alisson Becker) -> 1 lot UPDATE
    // RAP cmwrt3yss002z2en76u8ka8cr (Alisson Becker) -> 1 RAP UPDATE
    // RAP cmwrt3ysx003u2en7drwhk6zm (Mohamed Salah) -> 1 RAP UPDATE
    // Lot cmwrtdcrp006v2en7aido1cr3 (Salah Rd 5) & cmwrzr8ap00asvagdi3jqwlut (Salah Rd 9) -> 2 lot UPDATE to player_mohamed_salah
    // Arena AuctionEvents:
    // 6 Alisson Lot 1 events -> UPDATE playerId to player_alisson_becker
    // 4 Salah events (Rd 5 & Rd 9) -> UPDATE playerId to player_mohamed_salah
    // Unbid duplicate test clone lots in Arena to delete:
    // - Alisson Becker 1795341514405: Round 2 Lot 8, Round 9 Lot 7 (2 lots)
    // - Alisson Becker 1795341473427: Round 4 Lot 22, Round 9 Lot 21 (2 lots)
    // - Ruben Dias 1795341473427: Round 3 Lot 17, Round 9 Lot 16 (2 lots)
    // - Lineup Test Midfielder A: Round 8 Lot 54, Round 9 Lot 51 (2 lots)
    // Total Arena lots to delete = 8 lots.
    // Unbid duplicate test clone RAP rows in Arena to delete:
    // - Alisson Becker 1795341514405 (cmwrt3yst00392en7xbj64g0d)
    // - Alisson Becker 1795341473427 (cmwrt3yst003k2en7p3zvd1aw)
    // - Ruben Dias 1795341473427 (cmwrt3yst003c2en7vxpmiyoq)
    // - Lineup Test Midfielder A (cmwrt3ysz004g2en7b3oka2ye)
    // Total Arena RAP rows to delete = 4 rows.
    // Unbid duplicate test clone AuctionEvents in Arena (16 events):
    // delete or null playerId for these 16 events.
    console.log('\n=== ARENA MODIFICATIONS ===');
    console.log('- AuctionLot remapped: 3 lots (Lot 1 Alisson -> player_alisson_becker, 2 Salah lots -> player_mohamed_salah)');
    console.log('- AuctionLot deleted: 8 unbid unsold lots (duplicate Alisson x4, duplicate Dias x2, Midfielder A x2)');
    console.log('- RoomAuctionPlayer remapped: 2 rows (Alisson -> player_alisson_becker, Salah -> player_mohamed_salah)');
    console.log('- RoomAuctionPlayer deleted: 4 rows (duplicate Alisson x2, duplicate Dias x1, Midfielder A x1)');
    console.log('- AuctionEvent remapped: 10 events (6 Alisson Lot 1 events -> player_alisson_becker, 4 Salah events -> player_mohamed_salah)');
    console.log('- AuctionEvent deleted/nulled: 16 events for unbid duplicate test lots');

    // 4. Verify Arena history preservation
    const arenaBids = await prisma.bid.count({ where: { lot: { roomId: arenaRoomId } } });
    const arenaPurchases = await prisma.playerPurchase.count({ where: { roomId: arenaRoomId } });
    const arenaEventsCount = await prisma.auctionEvent.count({ where: { roomId: arenaRoomId } });
    const arenaTeams = await prisma.team.count({ where: { roomId: arenaRoomId } });
    const arenaMembers = await prisma.roomMembership.count({ where: { roomId: arenaRoomId } });

    console.log('\n=== ARENA PRESERVATION TARGETS ===');
    console.log(`- Bids to preserve: ${arenaBids} (must remain ${arenaBids})`);
    console.log(`- Purchases to preserve: ${arenaPurchases} (must remain ${arenaPurchases})`);
    console.log(`- Teams to preserve: ${arenaTeams} (must remain ${arenaTeams})`);
    console.log(`- Memberships to preserve: ${arenaMembers} (must remain ${arenaMembers})`);
    console.log(`- Total Events in Arena: ${arenaEventsCount}`);

    // 5. Player deletions
    console.log('\n=== PLAYER DELETION ===');
    console.log(`- Total players before: ${await prisma.player.count()}`);
    console.log(`- Contaminated players to delete: ${contamPlayerIds.length}`);
    console.log(`- Expected players after: 220`);
  } finally {
    await prisma.$disconnect();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
