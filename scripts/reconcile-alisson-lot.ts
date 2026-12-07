import { PrismaClient, LotStatus, AuctionEventType } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('=== STARTING OPTION A RECONCILIATION: ALISSON BECKER LOT ===\n');

  // 1. Mandatory Database Verification
  const dbResult = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database();');
  const currentDb = dbResult[0]?.current_database;
  console.log(`Connected Database: ${currentDb}`);
  if (currentDb !== 'fuboauc') {
    throw new Error(`CRITICAL ABORT: Expected fuboauc database, but connected to "${currentDb}"!`);
  }

  const roomId = 'cmwrsinn300042en7b741v4ir';
  const lotId = 'cmwrtdbg8004r2en7dkmxpsw9';
  const playerId = 'player_alisson_becker';
  const madridTeamId = 'cmwrszh2f002d2en7tadthjdb';
  const auctionId = 'cmwrtddi700892en7s4sxjwe8';
  const purchasePrice = 15.0;
  const historicalTimestamp = new Date('2026-11-22T12:30:14.136Z');

  // 2. Pre-Reconciliation Verification
  const lotBefore = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    include: { bids: true, currentWinningTeam: true },
  });
  if (!lotBefore) throw new Error(`Lot ${lotId} not found.`);
  if (lotBefore.status !== LotStatus.IN_AUCTION) {
    throw new Error(`Expected lot status IN_AUCTION, but found ${lotBefore.status}`);
  }
  if (lotBefore.currentWinningTeamId !== madridTeamId) {
    throw new Error(`Expected currentWinningTeamId to be Madrid (${madridTeamId}), but found ${lotBefore.currentWinningTeamId}`);
  }
  if (lotBefore.currentPrice !== purchasePrice) {
    throw new Error(`Expected currentPrice to be ${purchasePrice}, but found ${lotBefore.currentPrice}`);
  }
  if (lotBefore.bids.length !== 3) {
    throw new Error(`Expected exactly 3 bids on lot, but found ${lotBefore.bids.length}`);
  }

  const madridBefore = await prisma.team.findUnique({
    where: { id: madridTeamId },
    include: { squad: true, purchases: true },
  });
  if (!madridBefore) throw new Error(`Madrid team ${madridTeamId} not found.`);
  if (madridBefore.purse !== 100.0) {
    throw new Error(`Expected Madrid purse 100.0, but found ${madridBefore.purse}`);
  }
  if (madridBefore.squad.length !== 0) {
    throw new Error(`Expected Madrid squad length 0, but found ${madridBefore.squad.length}`);
  }

  console.log('Pre-conditions verified successfully:');
  console.log(`  Lot: ${lotBefore.id} [${lotBefore.status}], Player: ${playerId}, Bids: ${lotBefore.bids.length}`);
  console.log(`  Madrid Team: ${madridBefore.name}, Current Purse: $${madridBefore.purse}M, Squad Count: ${madridBefore.squad.length}`);

  // 3. Execute Atomic Reconciliation Transaction
  console.log('\nExecuting atomic reconciliation transaction...');
  const txResult = await prisma.$transaction(async (tx) => {
    // A. Update AuctionLot
    const updatedLot = await tx.auctionLot.update({
      where: { id: lotId },
      data: {
        status: LotStatus.SOLD,
        soldToTeamId: madridTeamId,
        soldPrice: purchasePrice,
        version: { increment: 1 },
      },
    });

    // B. Deduct Madrid Purse
    const updatedTeam = await tx.team.update({
      where: { id: madridTeamId },
      data: {
        purse: { decrement: purchasePrice },
      },
    });

    // C. Create PlayerPurchase
    const newPurchase = await tx.playerPurchase.create({
      data: {
        roomId,
        teamId: madridTeamId,
        playerId,
        price: purchasePrice,
        roundNumber: 1,
        purchasedAt: historicalTimestamp,
      },
    });

    // D. Create Squad Entry
    const newSquad = await tx.squad.create({
      data: {
        teamId: madridTeamId,
        playerId,
        purchasePrice,
        acquiredVia: 'AUCTION',
        acquiredAt: historicalTimestamp,
      },
    });

    // E. Update RoomAuctionPlayer
    const updatedRap = await tx.roomAuctionPlayer.updateMany({
      where: { roomId, playerId },
      data: { status: 'SOLD' },
    });

    // F. Create TeamPurseTransaction Ledger Entry
    const newPurseTx = await tx.teamPurseTransaction.create({
      data: {
        teamId: madridTeamId,
        roomId,
        amount: -purchasePrice,
        balanceAfter: updatedTeam.purse,
        reason: `AUCTION_PURCHASE: Alisson Becker (${purchasePrice}M)`,
        referenceId: lotId,
        createdAt: historicalTimestamp,
      },
    });

    // G. Create AuctionEvent: PLAYER_SOLD
    const newEvent = await tx.auctionEvent.create({
      data: {
        roomId,
        auctionId,
        type: AuctionEventType.PLAYER_SOLD,
        playerId,
        teamId: madridTeamId,
        amount: purchasePrice,
        details: {
          lotId,
          playerName: 'Alisson Becker',
          teamName: 'Madrid',
          finalPrice: purchasePrice,
          roundNumber: 1,
          reconciled: true,
          reconciledAt: new Date().toISOString(),
          note: 'Reconciled historical unfinalized lot from server crash at 2026-11-22T12:30:14.136Z',
        },
        timestamp: new Date(),
      },
    });

    return {
      updatedLot,
      updatedTeam,
      newPurchase,
      newSquad,
      updatedRap,
      newPurseTx,
      newEvent,
    };
  });

  console.log('Transaction committed successfully!\n');

  // 4. Post-Reconciliation Verification
  console.log('--- POST-RECONCILIATION VERIFICATION ---');
  console.log(`Updated Lot Status: ${txResult.updatedLot.status}`);
  console.log(`Updated Lot SoldToTeamId: ${txResult.updatedLot.soldToTeamId}`);
  console.log(`Updated Lot SoldPrice: $${txResult.updatedLot.soldPrice}M`);
  console.log(`Updated Lot Version: ${txResult.updatedLot.version}`);
  console.log(`Madrid Purse After Deduction: $${txResult.updatedTeam.purse}M`);
  console.log(`PlayerPurchase Created: ID ${txResult.newPurchase.id}, Price $${txResult.newPurchase.price}M, Round ${txResult.newPurchase.roundNumber}`);
  console.log(`Squad Entry Created: ID ${txResult.newSquad.id}, AcquiredVia ${txResult.newSquad.acquiredVia}`);
  console.log(`RoomAuctionPlayer Updated Count: ${txResult.updatedRap.count}`);
  console.log(`Purse Transaction Created: ID ${txResult.newPurseTx.id}, Amount ${txResult.newPurseTx.amount}, BalanceAfter $${txResult.newPurseTx.balanceAfter}M`);
  console.log(`AuctionEvent Created: ID ${txResult.newEvent.id}, Type ${txResult.newEvent.type}, Amount $${txResult.newEvent.amount}M`);

  // 5. Verify Full Room Consistency
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      teams: {
        include: { squad: { include: { player: true } }, purchases: true },
      },
      purchases: true,
      auction: true,
    },
  });

  console.log('\n--- FULL ROOM INTEGRITY SUMMARY ---');
  console.log(`Room Status: ${room?.status}`);
  console.log(`Auction Status: ${room?.auction?.status}`);
  console.log(`Total Purchases in Room: ${room?.purchases.length}`);
  for (const t of room?.teams || []) {
    console.log(`  Team ${t.name}: Purse=$${t.purse}M, Squad Count=${t.squad.length}, Purchases=${t.purchases.length}`);
    for (const s of t.squad) {
      console.log(`    - ${s.player.name} (${s.player.primaryPosition}, Rating ${s.player.overallRating}) - $${s.purchasePrice}M`);
    }
  }

  // Check lot breakdown
  const lotStats = await prisma.auctionLot.groupBy({
    by: ['status'],
    where: { roomId },
    _count: true,
  });
  console.log(`\nLot Breakdown in Room: ${JSON.stringify(lotStats)}`);

  // Verify all 3 bids remain intact
  const bidsCount = await prisma.bid.count({ where: { lotId } });
  console.log(`Bids on Lot 1: ${bidsCount} (must be 3)`);
  if (bidsCount !== 3) {
    throw new Error(`CRITICAL: Expected 3 bids on lot, but found ${bidsCount}`);
  }

  console.log('\n=== RECONCILIATION COMPLETED SUCCESSFULLY ===');
}

main()
  .catch((e) => {
    console.error('Reconciliation failed with error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
