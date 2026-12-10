import { prisma } from '../../src/lib/prisma';
import { registerUser } from '../../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode } from '../../src/modules/rooms/service';
import { createTeam } from '../../src/modules/teams/service';
import { generateRoomAuctionPool } from '../../src/modules/auction/player-randomization.service';
import { initializeAuctionForRoom, startAuction } from '../../src/modules/auction/auction-state.service';
import { placeBid } from '../../src/modules/auction/bidding.service';
import { RoomVisibility, RoomStatus, AuctionMode } from '@prisma/client';

/**
 * Category weights for the small pools tests draw and then bid on. The draw weight the catalog's
 * removed AVERAGE and LOWER players had goes to EMERGING (now the cheapest players), so a tiny
 * pool stays cheap enough for a team to afford an opening bid while keeping money back for the
 * rest of its squad.
 */
export const SMALL_POOL_CATEGORY_WEIGHTS = { EMERGING: 50 };

/**
 * Shared fixture for auction lock/timer tests: a fresh room with two teams and an
 * active first lot. No socket server is started, so no background timer runs.
 * All rows are tracked for cleanup. Test DB only (enforced by tests/setup/test-db-guard.ts).
 */
export interface Arena {
  roomId: string;
  adminId: string;
  /** Session-backed token for the room admin (real Session row). */
  adminToken: string;
  bidderA: { userId: string; teamId: string; token: string };
  bidderB: { userId: string; teamId: string; token: string };
}

/**
 * @param defaults.initialPurse  every arena's starting purse (default $100M). A file that tests
 *   locks and timers, not money, can give a large purse: with $100M, the money kept back for a
 *   legal eleven sometimes leaves too little for the opening bid on a randomly drawn pool.
 */
export function createAuctionFixture(prefix: string, defaults: { initialPurse?: number } = {}) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const roomIds: string[] = [];
  const userIds: string[] = [];
  let seq = 0;

  const tokens = new Map<string, string>();

  async function newUser(tag: string) {
    seq++;
    const res = await registerUser({
      email: `${prefix}_${tag}_${seq}_${stamp}@fixture.test`,
      username: `${prefix}${tag}${seq}${stamp}`.slice(0, 20),
      password: 'Password123!',
    });
    userIds.push(res.user.id);
    tokens.set(res.user.id, res.token);
    return res.user.id;
  }

  /**
   * @param options.start        start the auction (default true); false leaves it READY
   * @param options.auctionMode  room auction mode; null = legacy room (default: service default, RUSH)
   * @param options.lobby        stay in the lobby: registration open (WAITING), pool drawn, not marked ready
   * @param options.maxTeams     franchise slots (default: service default, 8)
   */
  async function setupArena(
    options: { start?: boolean; auctionMode?: AuctionMode | null; lobby?: boolean; maxTeams?: number } = {}
  ): Promise<Arena> {
    const adminId = await newUser('ad');
    const aId = await newUser('a');
    const bId = await newUser('b');

    const room = await createRoom(adminId, {
      name: `${prefix} Arena ${seq}`,
      visibility: RoomVisibility.PRIVATE,
      initialPurse: defaults.initialPurse ?? 100,
      squadSize: 15,
      minPlayers: 11,
      playersPerRound: 4,
      ...(options.auctionMode !== undefined ? { auctionMode: options.auctionMode } : {}),
    } as any);
    roomIds.push(room.id);

    await joinRoomByCode(aId, room.code);
    await joinRoomByCode(bId, room.code);
    const teamA = await createTeam(aId, room.id, { name: `Alpha ${seq}` });
    const teamB = await createTeam(bId, room.id, { name: `Bravo ${seq}` });
    // Set after joining: the admin counts toward the room's member capacity too.
    if (options.maxTeams !== undefined) {
      await prisma.room.update({ where: { id: room.id }, data: { maxTeams: options.maxTeams } });
    }

    await generateRoomAuctionPool(room.id, { totalRounds: 2, categoryWeights: SMALL_POOL_CATEGORY_WEIGHTS } as any);
    await prisma.roomSettings.update({ where: { roomId: room.id }, data: { isPoolLocked: true } });
    if (!options.lobby) {
      await updateRoomStatus(adminId, room.id, RoomStatus.REGISTRATION_CLOSED);
      await updateRoomStatus(adminId, room.id, RoomStatus.AUCTION_READY);
      await initializeAuctionForRoom(room.id, adminId);
      if (options.start !== false) {
        await startAuction(room.id, adminId);
      }
    }

    return {
      roomId: room.id,
      adminId,
      adminToken: tokens.get(adminId)!,
      bidderA: { userId: aId, teamId: teamA.id, token: tokens.get(aId)! },
      bidderB: { userId: bId, teamId: teamB.id, token: tokens.get(bId)! },
    };
  }

  async function currentLot(roomId: string) {
    const auction = await prisma.auction.findUniqueOrThrow({ where: { roomId } });
    return prisma.auctionLot.findUniqueOrThrow({ where: { id: auction.currentLotId! } });
  }

  async function expireCurrentLot(roomId: string, msAgo = 2000) {
    const lot = await currentLot(roomId);
    const past = new Date(Date.now() - msAgo);
    await prisma.auctionLot.update({ where: { id: lot.id }, data: { timerEndsAt: past } });
    await prisma.auction.update({ where: { roomId }, data: { timerEndsAt: past } });
    return lot;
  }

  async function bidOpening(arena: Arena, who: 'A' | 'B' = 'A') {
    const lot = await currentLot(arena.roomId);
    const b = who === 'A' ? arena.bidderA : arena.bidderB;
    await placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: b.teamId, userId: b.userId, amount: lot.basePrice });
    return { lot, price: lot.basePrice, teamId: b.teamId };
  }

  async function cleanup() {
    for (const roomId of roomIds) {
      await prisma.bid.deleteMany({ where: { lot: { roomId } } });
      await prisma.squad.deleteMany({ where: { team: { roomId } } });
      await prisma.playerPurchase.deleteMany({ where: { roomId } });
      await prisma.teamPurseTransaction.deleteMany({ where: { roomId } });
      await prisma.auctionEvent.deleteMany({ where: { roomId } });
      await prisma.auctionLot.deleteMany({ where: { roomId } });
      await prisma.auctionRound.deleteMany({ where: { roomId } });
      await prisma.auction.deleteMany({ where: { roomId } });
      await prisma.roomAuctionPlayer.deleteMany({ where: { roomId } });
      await prisma.teamMember.deleteMany({ where: { team: { roomId } } });
      await prisma.team.deleteMany({ where: { roomId } });
      await prisma.roomMembership.deleteMany({ where: { roomId } });
      await prisma.roomSettings.deleteMany({ where: { roomId } });
      await prisma.room.deleteMany({ where: { id: roomId } });
    }
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  return { setupArena, currentLot, expireCurrentLot, bidOpening, cleanup, roomIds };
}
