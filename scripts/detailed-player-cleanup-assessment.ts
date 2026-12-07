import { PrismaClient } from '@prisma/client';
import { INITIAL_PLAYER_CATALOG } from '../src/modules/players/data/players-catalog';
import { PlayerInput } from '../src/modules/players/types';
import * as fs from 'fs';
import * as path from 'path';

interface RoomSummary {
  id: string;
  name: string;
  code: string;
  status: string;
}

interface ContaminatedPlayerAssessment {
  id: string;
  name: string;
  createdAt: Date;
  primaryPosition: string;
  overallRating: number;
  performanceCategory: string;
  reason: string;
  counts: {
    roomAuctionPlayer: number;
    auctionLot: number;
    squad: number;
    playerPurchase: number;
    finalLineupPlayer: number;
    tradeOfferPlayer: number;
    tradePlayerTransfer: number;
    matchEventPlayer: number;
    matchEventAssist: number;
    matchMvp: number;
    auctionEvent: number;
    totalReferences: number;
  };
  rooms: RoomSummary[];
  squadDetails: { teamId: string; teamName: string | undefined; purchasePrice: number }[];
  purchaseDetails: { teamId: string; teamName: string | undefined; price: number; round: number }[];
}

function getTargetDatabaseUrl(): string {
  const useTestDb =
    process.argv.includes('--test') ||
    Boolean(process.env.DATABASE_URL_TEST && !process.env.DATABASE_URL);

  if (process.env.DATABASE_URL_TEST && (useTestDb || process.argv.includes('--test'))) {
    return process.env.DATABASE_URL_TEST;
  }
  if (process.env.DATABASE_URL && !useTestDb) {
    return process.env.DATABASE_URL;
  }

  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    if (useTestDb) {
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('DATABASE_URL_TEST=')) {
          return trimmed.replace(/^DATABASE_URL_TEST=/, '').replace(/^["']|["']$/g, '').trim();
        }
      }
    }
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('DATABASE_URL=')) {
        return trimmed.replace(/^DATABASE_URL=/, '').replace(/^["']|["']$/g, '').trim();
      }
    }
  }
  return process.env.DATABASE_URL || '';
}

async function runDetailedAssessment() {
  const targetUrl = getTargetDatabaseUrl();
  const prisma = new PrismaClient({
    datasources: {
      db: { url: targetUrl },
    },
  });

  try {
    // 1. Verify DB
    const dbNameResult = await prisma.$queryRawUnsafe<{ db: string }[]>(
      'SELECT current_database() as db'
    );
    const liveDbName = dbNameResult[0]?.db ?? 'unknown';
    console.log(`[ASSESSMENT] Connected strictly to: "${liveDbName}"`);

    // 2. Identify catalog player IDs and names
    const catalogMapByName = new Map<string, PlayerInput>();
    const catalogMapById = new Map<string, PlayerInput>();
    for (const p of INITIAL_PLAYER_CATALOG) {
      const generatedId = p.id || `player_${p.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      catalogMapByName.set(p.name.toLowerCase().trim(), p);
      catalogMapById.set(generatedId, p);
    }

    const allPlayers = await prisma.player.findMany({
      orderBy: { createdAt: 'asc' },
    });

    const contaminatedPlayers = allPlayers.filter(
      (p) => !catalogMapByName.has(p.name.toLowerCase().trim()) && !catalogMapById.has(p.id)
    );

    console.log(`[ASSESSMENT] Total contaminated players: ${contaminatedPlayers.length}`);

    // Collect all room IDs referenced across all contaminated players
    const allReferencedRoomIds = new Set<string>();

    const detailedPlayerAssessments: ContaminatedPlayerAssessment[] = [];

    for (const p of contaminatedPlayers) {
      // Reason for classification
      let reason = '';
      if (/^\w+ \d{13}$/.test(p.name)) {
        reason = `Timestamped duplicate created during test execution (name has 13-digit Unix timestamp suffix '${p.name.split(' ').pop()}')`;
      } else if (p.name.startsWith('Lineup Test')) {
        reason = `Explicit test fixture created for lineup testing ('${p.name}')`;
      } else {
        reason = `Non-catalog player not present in official 220-player INITIAL_PLAYER_CATALOG`;
      }

      // Query references using bounded tuple Promise.all calls to preserve full Prisma type inference
      const [
        roomAuctionPlayers,
        auctionLots,
        squads,
        purchases,
        lineupPositions,
      ] = await Promise.all([
        prisma.roomAuctionPlayer.findMany({
          where: { playerId: p.id },
          include: { room: true },
        }),
        prisma.auctionLot.findMany({
          where: { playerId: p.id },
          include: { room: true },
        }),
        prisma.squad.findMany({
          where: { playerId: p.id },
          include: { team: { include: { room: true } } },
        }),
        prisma.playerPurchase.findMany({
          where: { playerId: p.id },
          include: { room: true, team: true },
        }),
        prisma.finalLineupPlayer.findMany({
          where: { playerId: p.id },
          include: { lineup: { include: { team: { include: { room: true } } } } },
        }),
      ]);

      const [
        tradeOfferPlayers,
        tradeTransfers,
        matchEventsAsPlayer,
        matchEventsAsAssist,
        mvpMatches,
        auctionEvents,
      ] = await Promise.all([
        prisma.tradeOfferPlayer.findMany({
          where: { playerId: p.id },
          include: { tradeOffer: { include: { room: true } } },
        }),
        prisma.tradePlayerTransfer.findMany({
          where: { playerId: p.id },
          include: { transaction: { include: { room: true } } },
        }),
        prisma.matchEvent.findMany({
          where: { playerId: p.id },
          include: { match: { include: { tournament: { include: { room: true } } } } },
        }),
        prisma.matchEvent.findMany({
          where: { assistPlayerId: p.id },
          include: { match: { include: { tournament: { include: { room: true } } } } },
        }),
        prisma.match.findMany({
          where: { mvpPlayerId: p.id },
          include: { tournament: { include: { room: true } } },
        }),
        prisma.auctionEvent.findMany({
          where: { playerId: p.id },
          include: { room: true },
        }),
      ]);

      // Collect rooms for this player
      const playerRooms = new Map<string, RoomSummary>();
      roomAuctionPlayers.forEach((rap) =>
        playerRooms.set(rap.roomId, {
          id: rap.room.id,
          name: rap.room.name,
          code: rap.room.code,
          status: rap.room.status,
        })
      );
      auctionLots.forEach((al) =>
        playerRooms.set(al.roomId, {
          id: al.room.id,
          name: al.room.name,
          code: al.room.code,
          status: al.room.status,
        })
      );
      squads.forEach((sq) => {
        if (sq.team?.room) {
          playerRooms.set(sq.team.roomId, {
            id: sq.team.room.id,
            name: sq.team.room.name,
            code: sq.team.room.code,
            status: sq.team.room.status,
          });
        }
      });
      purchases.forEach((pu) =>
        playerRooms.set(pu.roomId, {
          id: pu.room.id,
          name: pu.room.name,
          code: pu.room.code,
          status: pu.room.status,
        })
      );
      lineupPositions.forEach((lp) => {
        if (lp.lineup?.team?.room) {
          playerRooms.set(lp.lineup.team.roomId, {
            id: lp.lineup.team.room.id,
            name: lp.lineup.team.room.name,
            code: lp.lineup.team.room.code,
            status: lp.lineup.team.room.status,
          });
        }
      });
      tradeOfferPlayers.forEach((top) => {
        if (top.tradeOffer?.room) {
          playerRooms.set(top.tradeOffer.roomId, {
            id: top.tradeOffer.room.id,
            name: top.tradeOffer.room.name,
            code: top.tradeOffer.room.code,
            status: top.tradeOffer.room.status,
          });
        }
      });
      tradeTransfers.forEach((tt) => {
        if (tt.transaction?.room) {
          playerRooms.set(tt.transaction.roomId, {
            id: tt.transaction.room.id,
            name: tt.transaction.room.name,
            code: tt.transaction.room.code,
            status: tt.transaction.room.status,
          });
        }
      });
      matchEventsAsPlayer.forEach((me) => {
        if (me.match?.tournament?.room) {
          const room = me.match.tournament.room;
          playerRooms.set(room.id, {
            id: room.id,
            name: room.name,
            code: room.code,
            status: room.status,
          });
        }
      });
      matchEventsAsAssist.forEach((me) => {
        if (me.match?.tournament?.room) {
          const room = me.match.tournament.room;
          playerRooms.set(room.id, {
            id: room.id,
            name: room.name,
            code: room.code,
            status: room.status,
          });
        }
      });
      mvpMatches.forEach((m) => {
        if (m.tournament?.room) {
          const room = m.tournament.room;
          playerRooms.set(room.id, {
            id: room.id,
            name: room.name,
            code: room.code,
            status: room.status,
          });
        }
      });
      auctionEvents.forEach((ae) =>
        playerRooms.set(ae.roomId, {
          id: ae.room.id,
          name: ae.room.name,
          code: ae.room.code,
          status: ae.room.status,
        })
      );

      playerRooms.forEach((r) => {
        allReferencedRoomIds.add(r.id);
      });

      detailedPlayerAssessments.push({
        id: p.id,
        name: p.name,
        createdAt: p.createdAt,
        primaryPosition: p.primaryPosition,
        overallRating: p.overallRating,
        performanceCategory: p.performanceCategory,
        reason,
        counts: {
          roomAuctionPlayer: roomAuctionPlayers.length,
          auctionLot: auctionLots.length,
          squad: squads.length,
          playerPurchase: purchases.length,
          finalLineupPlayer: lineupPositions.length,
          tradeOfferPlayer: tradeOfferPlayers.length,
          tradePlayerTransfer: tradeTransfers.length,
          matchEventPlayer: matchEventsAsPlayer.length,
          matchEventAssist: matchEventsAsAssist.length,
          matchMvp: mvpMatches.length,
          auctionEvent: auctionEvents.length,
          totalReferences:
            roomAuctionPlayers.length +
            auctionLots.length +
            squads.length +
            purchases.length +
            lineupPositions.length +
            tradeOfferPlayers.length +
            tradeTransfers.length +
            matchEventsAsPlayer.length +
            matchEventsAsAssist.length +
            mvpMatches.length +
            auctionEvents.length,
        },
        rooms: Array.from(playerRooms.values()),
        squadDetails: squads.map((s) => ({
          teamId: s.teamId,
          teamName: s.team?.name,
          purchasePrice: s.purchasePrice,
        })),
        purchaseDetails: purchases.map((pu) => ({
          teamId: pu.teamId,
          teamName: pu.team?.name,
          price: pu.price,
          round: pu.roundNumber,
        })),
      });
    }

    // Inspect all rooms referenced by contaminated players
    const referencedRooms = await prisma.room.findMany({
      where: { id: { in: Array.from(allReferencedRoomIds) } },
      include: {
        admin: { select: { id: true, email: true, username: true } },
        members: true,
        teams: { select: { id: true, name: true } },
        _count: {
          select: {
            members: true,
            teams: true,
            auctionRounds: true,
            auctionLots: true,
            purchases: true,
            auctionPlayers: true,
            messages: true,
            tradeOffers: true,
            tournaments: true,
          },
        },
      },
    });

    // Also check total rooms in the entire database
    const allRoomsInDb = await prisma.room.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        visibility: true,
        status: true,
        createdAt: true,
        admin: { select: { email: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const report = {
      timestamp: new Date().toISOString(),
      database: liveDbName,
      totalPlayersInDb: allPlayers.length,
      officialCatalogCount: INITIAL_PLAYER_CATALOG.length,
      contaminatedPlayersCount: contaminatedPlayers.length,
      contaminatedPlayers: detailedPlayerAssessments,
      allRoomsCount: allRoomsInDb.length,
      allRoomsInDb,
      referencedRoomsCount: referencedRooms.length,
      referencedRooms: referencedRooms.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        visibility: r.visibility,
        status: r.status,
        createdAt: r.createdAt,
        admin: r.admin,
        counts: r._count,
        isClearlyTest:
          r.name.includes('Test') ||
          r.name.includes('Live Auction') ||
          r.name.includes('Premier League 17') ||
          r.name.includes('E2E') ||
          r.admin.email.includes('test') ||
          r.admin.email.includes('auction_admin') ||
          r.admin.email.includes('arena.com') ||
          r.admin.email.includes('arena.test'),
      })),
    };

    const outputFilename = liveDbName.includes('test')
      ? 'test-db-cleanup-assessment.json'
      : 'dev-db-cleanup-assessment.json';

    fs.writeFileSync(outputFilename, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[ASSESSMENT] Full assessment written to ${outputFilename}`);
    console.log(`[ASSESSMENT] Summary:`);
    console.log(`- Database: ${liveDbName}`);
    console.log(`- Contaminated Players: ${contaminatedPlayers.length}`);
    console.log(`- Referenced Rooms: ${referencedRooms.length}`);
    console.log(`- Total Rooms in database: ${allRoomsInDb.length}`);
  } finally {
    await prisma.$disconnect();
  }
}

runDetailedAssessment().catch((err) => {
  console.error('[ASSESSMENT ERROR]', err);
  process.exit(1);
});
