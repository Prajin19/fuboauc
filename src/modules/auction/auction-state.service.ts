import { prisma } from '@/lib/prisma';
import {
  AuctionStatus,
  AuctionEventType,
  LotStatus,
  RoundStatus,
  RoomStatus,
  PlayerPosition,
  Prisma,
} from '@prisma/client';
import { UNSOLD_RETURN_PRICE } from '../players/rating-pricing';
import { calculateMaximumAffordableBid } from './bidding.service';
import {
  AuctionSnapshot,
  CurrentLotInfo,
  AuctionTeamScoreboardItem,
  PurchasedPlayerItem,
  BidItem,
  SaleItem,
  AuctionSettingsSnapshot,
  PlayerDetails,
} from './types';
import { toScoutingPlayerDto } from '../players/scouting-dto';
import { lotOpening } from './lot-opening.store';
import { catalogShortfallForTeams, generateRoomAuctionPool, topUpPoolForTeams } from './player-randomization.service';
import { describeSquadNeeds, loadRoomPositionState, positionName } from '../squad/squad-positions';

export class AuctionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuctionStateError';
  }
}

/** Raised when an advance is attempted while the auction is paused (expected, recoverable). */
export class AuctionPausedError extends AuctionStateError {
  constructor(message = 'The auction is paused. Resume it before moving to the next lot.') {
    super(message);
    this.name = 'AuctionPausedError';
  }
}

/**
 * Standard classification of player positions into 4 scoreboard categories:
 * - GK: Goalkeepers
 * - DEF: Defenders (CB, LB, RB, LWB, RWB)
 * - MID: Midfielders (DMF, CMF, AMF, LMF, RMF)
 * - ATT: Attackers (CF, SS, LWF, RWF)
 */
export function classifyPosition(pos: string): 'GK' | 'DEF' | 'MID' | 'ATT' {
  if (pos === 'GK') return 'GK';
  if (['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(pos)) return 'DEF';
  if (['DMF', 'CMF', 'AMF', 'LMF', 'RMF'].includes(pos)) return 'MID';
  if (['CF', 'SS', 'LWF', 'RWF'].includes(pos)) return 'ATT';
  return 'ATT';
}

/**
 * Initializes the auction for a room that is in AUCTION_READY state.
 * Generates AuctionRound and AuctionLot records from the locked player pool if not present.
 */
export async function initializeAuctionForRoom(roomId: string, adminUserId: string) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      settings: true,
      teams: {
        include: {
          members: true,
        },
      },
      auctionPlayers: {
        include: { player: true },
        orderBy: [{ assignedRound: 'asc' }, { selectionOrder: 'asc' }],
      },
    },
  });

  if (!room) {
    throw new AuctionStateError('Room not found.');
  }

  if (room.adminId !== adminUserId) {
    throw new AuctionStateError('Only the room administrator can initialize the auction.');
  }

  if (room.status !== RoomStatus.AUCTION_READY && room.status !== RoomStatus.AUCTION_ACTIVE) {
    throw new AuctionStateError(
      `Room must be in AUCTION_READY state to initialize auction (current: ${room.status}).`
    );
  }

  if (room.teams.length < 2) {
    throw new AuctionStateError('At least 2 teams are required to start an auction.');
  }

  // Nobody previews or generates the pool by hand: the server draws it now if there is none
  // (the top-up and lock below then apply as usual).
  if (room.auctionPlayers.length === 0) {
    await generateRoomAuctionPool(roomId, {}, false, { onlyIfEmpty: true });
  }

  // Every team must be able to field a legal eleven; the catalog itself may be too small.
  const catalogShort = await catalogShortfallForTeams(prisma, room.teams.length);
  if (catalogShort.length > 0) {
    throw new AuctionStateError(
      `The player catalog cannot give ${room.teams.length} teams a legal eleven each: there are not enough players who can play ${catalogShort
        .map(positionName)
        .join(', ')}. Reduce the number of teams or import more players.`
    );
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // 1. PostgreSQL Row-Level Lock on Room record to serialize auction initialization per room
      //    (also serializes with pool generation/exclusion, which lock Room FOR NO KEY UPDATE).
      await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR UPDATE`;

      // Lock the pool and read it under the same room lock, so a concurrent re-roll can
      // never change the pool between reading it and creating lots from it.
      const lockedSettings = await tx.roomSettings.findUnique({ where: { roomId } });
      if (lockedSettings && !lockedSettings.isPoolLocked) {
        // Teams are final now. A pool the admin did not lock is topped up with whatever it
        // lacks for every team to field a legal eleven (it may have been generated while
        // fewer teams had joined). A pool the admin locked is used exactly as reviewed.
        if ((await tx.auctionLot.count({ where: { roomId } })) === 0) {
          await topUpPoolForTeams(tx, roomId, room.teams.length);
        }
        await tx.roomSettings.update({
          where: { roomId },
          data: { isPoolLocked: true },
        });
      }

      // 2. Check if auction already exists under lock
      let auction = await tx.auction.findUnique({ where: { roomId } });

      // 3. Check if rounds & lots exist under lock
      const existingRounds = await tx.auctionRound.findMany({
        where: { roomId },
        include: { lots: true },
      });

      // If already initialized with rounds and auction, return existing auction idempotently
      if (existingRounds.length > 0 && auction) {
        return auction;
      }

      if (existingRounds.length === 0) {
        const poolPlayers = await tx.roomAuctionPlayer.findMany({
          where: { roomId },
          include: { player: true },
          orderBy: [{ assignedRound: 'asc' }, { selectionOrder: 'asc' }],
        });
        if (poolPlayers.length === 0) {
          throw new AuctionStateError('No auction player pool could be drawn for this room.');
        }

        // Group scheduled players by assignedRound
        const roundMap = new Map<number, typeof poolPlayers>();
        for (const ap of poolPlayers) {
          const roundNum = ap.assignedRound || 1;
          if (!roundMap.has(roundNum)) {
            roundMap.set(roundNum, []);
          }
          roundMap.get(roundNum)!.push(ap);
        }

        const sortedRoundNums = Array.from(roundMap.keys()).sort((a, b) => a - b);

        for (const roundNum of sortedRoundNums) {
          // Check if round already exists (idempotent guard)
          const existingRound = await tx.auctionRound.findUnique({
            where: {
              roomId_roundNumber: {
                roomId,
                roundNumber: roundNum,
              },
            },
          });

          const round = existingRound || (await tx.auctionRound.create({
            data: {
              roomId,
              roundNumber: roundNum,
              status: RoundStatus.PENDING,
            },
          }));

          const playersInRound = roundMap.get(roundNum)!;
          for (let i = 0; i < playersInRound.length; i++) {
            const ap = playersInRound[i];
            const existingLot = await tx.auctionLot.findFirst({
              where: {
                roundId: round.id,
                playerId: ap.playerId,
              },
            });

            if (!existingLot) {
              await tx.auctionLot.create({
                data: {
                  roundId: round.id,
                  roomId,
                  playerId: ap.playerId,
                  lotOrder: ap.selectionOrder || i + 1,
                  status: LotStatus.UPCOMING,
                  basePrice: ap.basePriceSnapshot,
                  currentPrice: ap.basePriceSnapshot,
                },
              });
            }
          }
        }
      }

      if (!auction) {
        auction = await tx.auction.create({
          data: {
            roomId,
            status: AuctionStatus.READY,
            currentRoundNumber: 1,
            version: 1,
          },
        });

        await tx.auctionEvent.create({
          data: {
            roomId,
            auctionId: auction.id,
            type: AuctionEventType.AUCTION_INITIALIZED,
            details: { initializedBy: adminUserId },
          },
        });
      }

      return auction;
    }, { timeout: 20000, maxWait: 10000 }); // lot creation for large pools can exceed Prisma's 5 s default
  } catch (error: any) {
    // If a concurrent request encountered a unique constraint (P2002),
    // the transaction was aborted. Do NOT query inside the failed tx.
    // Instead, recover by reading the committed state outside the failed transaction!
    if (error?.code === 'P2002' || error.message?.includes('Unique constraint failed')) {
      const committedAuction = await prisma.auction.findUnique({ where: { roomId } });
      const committedRounds = await prisma.auctionRound.findMany({
        where: { roomId },
        include: { lots: true },
      });
      if (committedAuction && committedRounds.length > 0) {
        return committedAuction;
      }
    }
    throw error;
  }
}

export type StartAuctionResult = {
  alreadyStarted: boolean;
  auction: any;
  currentLot: any;
  lot: any;
  round: any;
  roundNumber: number;
};

/**
 * Starts the auction, setting Room to AUCTION_ACTIVE and presenting the first lot.
 * Safe to retry idempotently without resetting timers or duplicating transitions.
 */
/**
 * Starts the auction: round 1's first lot goes on the block. `holdMs` adds time before its
 * countdown runs, for the room's managers to arrive on the auction screen; bidding on it opens
 * when they have (setOpeningLotDeadline), the hold being the most they wait.
 */
export async function startAuction(roomId: string, adminUserId: string, opts: { holdMs?: number } = {}): Promise<StartAuctionResult> {
  // Ensure initialized
  await initializeAuctionForRoom(roomId, adminUserId);

  try {
    return await prisma.$transaction(async (tx) => {
      // Row lock on the Room to serialize concurrent start requests
      await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR UPDATE`;

      const room = await tx.room.findUnique({
        where: { id: roomId },
        include: { settings: true },
      });

      if (!room || !room.settings) {
        throw new AuctionStateError('Room or settings not found.');
      }

      let auction = await tx.auction.findUnique({ where: { roomId } });
      if (!auction) {
        throw new AuctionStateError('Auction record not found.');
      }

      // Idempotency: If already LOT_ACTIVE, do not reset timer, recreate events, or fail
      if (auction.status === AuctionStatus.LOT_ACTIVE) {
        const activeLot = await tx.auctionLot.findUnique({
          where: { id: auction.currentLotId || undefined },
          include: { player: true, round: true },
        });
        return {
          alreadyStarted: true,
          auction,
          currentLot: activeLot,
          lot: activeLot,
          round: activeLot?.round,
          roundNumber: auction.currentRoundNumber,
        };
      }

      // A paused auction must be continued with Resume; starting it again would restart
      // round 1 and reactivate lots that were already sold or closed.
      if (auction.status === AuctionStatus.AUCTION_PAUSED || auction.isPaused) {
        throw new AuctionStateError(
          'The auction is paused. Use Resume to continue the current lot; it cannot be started again.'
        );
      }

      // Start is a one-time transition from READY only.
      if (auction.status !== AuctionStatus.READY) {
        throw new AuctionStateError(`Cannot start auction from state: ${auction.status}.`);
      }

      // Find Round 1
      const round1 = await tx.auctionRound.findFirst({
        where: { roomId, roundNumber: 1 },
        include: {
          lots: {
            orderBy: { lotOrder: 'asc' },
            include: { player: true },
          },
        },
      });

      if (!round1 || round1.lots.length === 0) {
        throw new AuctionStateError('No lots found for Round 1.');
      }

      const firstLot = round1.lots[0];

      // Never reset or reactivate an existing lot: round 1 must never have started and
      // no lot in this room may ever have been presented.
      if (round1.status !== RoundStatus.PENDING) {
        throw new AuctionStateError('Round 1 has already started; the auction cannot be started again.');
      }
      const presentedLots = await tx.auctionLot.count({
        where: { roomId, status: { not: LotStatus.UPCOMING } },
      });
      if (firstLot.status !== LotStatus.UPCOMING || presentedLots > 0) {
        throw new AuctionStateError('Auction lots have already been presented; the auction cannot be started again.');
      }
      const now = new Date();
      const countdownSeconds = room.settings.baseCountdownSeconds;
      const timerEndsAt = new Date(now.getTime() + Math.max(0, opts.holdMs ?? 0) + countdownSeconds * 1000);

      // Update Room
      await tx.room.update({
        where: { id: roomId },
        data: { status: RoomStatus.AUCTION_ACTIVE },
      });

      // Update Round 1
      await tx.auctionRound.update({
        where: { id: round1.id },
        data: { status: RoundStatus.ACTIVE },
      });

      // Update First Lot
      await tx.auctionLot.update({
        where: { id: firstLot.id },
        data: {
          status: LotStatus.IN_AUCTION,
          timerEndsAt,
        },
      });

      // Update RoomAuctionPlayer
      await tx.roomAuctionPlayer.updateMany({
        where: { roomId, playerId: firstLot.playerId },
        data: { status: 'CURRENT' },
      });

      // Update Auction
      auction = await tx.auction.update({
        where: { roomId },
        data: {
          status: AuctionStatus.LOT_ACTIVE,
          currentRoundNumber: 1,
          currentLotId: firstLot.id,
          currentLotOrder: firstLot.lotOrder,
          currentHighestBid: null,
          currentHighestTeamId: null,
          currentHighestBidderId: null,
          timerEndsAt,
          isPaused: false,
          pausedAt: null,
          remainingSeconds: null,
          version: { increment: 1 },
        },
      });

      // Record Events
      await tx.auctionEvent.create({
        data: {
          roomId,
          auctionId: auction.id,
          type: AuctionEventType.AUCTION_STARTED,
          details: { startedBy: adminUserId },
          timestamp: now,
        },
      });

      await tx.auctionEvent.create({
        data: {
          roomId,
          auctionId: auction.id,
          type: AuctionEventType.ROUND_STARTED,
          details: { roundNumber: 1 },
          timestamp: now,
        },
      });

      await tx.auctionEvent.create({
        data: {
          roomId,
          auctionId: auction.id,
          type: AuctionEventType.LOT_PRESENTED,
          playerId: firstLot.playerId,
          amount: firstLot.basePrice,
          details: {
            lotId: firstLot.id,
            playerName: firstLot.player.name,
            basePrice: firstLot.basePrice,
          },
          timestamp: now,
        },
      });

      return {
        alreadyStarted: false,
        auction,
        currentLot: firstLot,
        lot: firstLot,
        round: round1,
        roundNumber: 1,
      };
    });
  } catch (error: any) {
    if (error?.code === 'P2002' || error.message?.includes('Unique constraint failed')) {
      const committedAuction = await prisma.auction.findUnique({ where: { roomId } });
      if (committedAuction) {
        const activeLot = await prisma.auctionLot.findUnique({
          where: { id: committedAuction.currentLotId || undefined },
          include: { player: true, round: true },
        });
        return {
          alreadyStarted: true,
          auction: committedAuction,
          currentLot: activeLot,
          lot: activeLot,
          round: activeLot?.round,
          roundNumber: committedAuction.currentRoundNumber,
        };
      }
    }
    throw error;
  }
}

/**
 * Pauses an active auction.
 */

/**
 * The held first lot opens: its countdown runs from `startsAt` (the base countdown), for everyone
 * at once. Only while it is still that lot, live, unpaused and without a bid. Returns the new
 * deadline, or null when the lot had moved on.
 */
export async function setOpeningLotDeadline(roomId: string, lotId: string, startsAt: Date): Promise<Date | null> {
  const settings = await prisma.roomSettings.findUnique({ where: { roomId }, select: { baseCountdownSeconds: true } });
  if (!settings) return null;
  const timerEndsAt = new Date(startsAt.getTime() + settings.baseCountdownSeconds * 1000);
  return prisma.$transaction(async (tx) => {
    const moved = await tx.auction.updateMany({
      where: { roomId, currentLotId: lotId, status: AuctionStatus.LOT_ACTIVE, isPaused: false, currentHighestBid: null },
      data: { timerEndsAt, version: { increment: 1 } },
    });
    if (moved.count === 0) return null;
    await tx.auctionLot.update({ where: { id: lotId }, data: { timerEndsAt } });
    return timerEndsAt;
  });
}
export async function pauseAuction(roomId: string, adminUserId: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new AuctionStateError('Room not found.');
  if (room.adminId !== adminUserId) {
    throw new AuctionStateError('Only room administrator can pause the auction.');
  }

  return await prisma.$transaction(async (tx) => {
    // Lock order shared with the closing paths and bidding: Room -> Lot -> Auction.
    // Pause therefore serializes with timer/recovery closes, Next Lot, ending the auction and bids,
    // and always sees their committed result.
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;

    const auction = await tx.auction.findUnique({ where: { roomId } });
    if (!auction) throw new AuctionStateError('Auction not found.');
    if (auction.isPaused || auction.status === AuctionStatus.AUCTION_PAUSED) {
      throw new AuctionStateError('Auction is already paused.');
    }
    if (auction.status !== AuctionStatus.LOT_ACTIVE) {
      throw new AuctionStateError('Can only pause an auction during an active lot.');
    }
    if (!auction.currentLotId) {
      throw new AuctionStateError('Can only pause an auction during an active lot.');
    }

    await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${auction.currentLotId} FOR UPDATE`;
    const lot = await tx.auctionLot.findUnique({ where: { id: auction.currentLotId } });
    if (!lot || lot.status !== LotStatus.IN_AUCTION) {
      throw new AuctionStateError('The current lot is not open, so the auction cannot be paused.');
    }

    // Remaining time comes from the lot's own (authoritative) deadline, read after any bid
    // that committed first, so an anti-sniping extension is preserved.
    const now = new Date();
    if (!lot.timerEndsAt || lot.timerEndsAt.getTime() <= now.getTime()) {
      throw new AuctionStateError('The current lot is closing and can no longer be paused.');
    }
    const remainingSeconds = Math.max(1, Math.ceil((lot.timerEndsAt.getTime() - now.getTime()) / 1000));

    const updated = await tx.auction.update({
      where: { roomId },
      data: {
        status: AuctionStatus.AUCTION_PAUSED,
        isPaused: true,
        pausedAt: now,
        remainingSeconds,
        version: { increment: 1 },
      },
    });

    await tx.auctionEvent.create({
      data: {
        roomId,
        auctionId: auction.id,
        type: AuctionEventType.AUCTION_PAUSED,
        details: { pausedBy: adminUserId, remainingSeconds },
        timestamp: now,
      },
    });

    return updated;
  });
}

/**
 * Resumes a paused auction.
 */
export async function resumeAuction(roomId: string, adminUserId: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new AuctionStateError('Room not found.');
  if (room.adminId !== adminUserId) {
    throw new AuctionStateError('Only room administrator can resume the auction.');
  }

  return await prisma.$transaction(async (tx) => {
    // Same lock order as pause, the closing paths and bidding: Room -> Lot -> Auction.
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;

    const auction = await tx.auction.findUnique({ where: { roomId } });
    if (!auction) throw new AuctionStateError('Auction not found.');
    if (!auction.isPaused && auction.status !== AuctionStatus.AUCTION_PAUSED) {
      throw new AuctionStateError('Auction is not paused.');
    }

    // Only an open current lot can be resumed. Inconsistent state is reported, never
    // silently repaired: pause flags stay set and no closed lot is modified. The teams can
    // still finish the auction with a Stop vote, which closes lots through the sale routine.
    if (!auction.currentLotId) {
      throw new AuctionStateError(
        'Cannot resume: the paused auction has no current lot. Use Next Lot to continue, or the teams can vote to stop the auction.'
      );
    }
    await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${auction.currentLotId} FOR UPDATE`;
    const lot = await tx.auctionLot.findUnique({ where: { id: auction.currentLotId } });
    if (!lot || lot.status !== LotStatus.IN_AUCTION) {
      throw new AuctionStateError(
        `Cannot resume: the current lot has already closed (status: ${lot?.status ?? 'missing'}). Use Next Lot to continue, or the teams can vote to stop the auction.`
      );
    }

    const now = new Date();
    const resumeSeconds = auction.remainingSeconds || 15;
    const newDeadline = new Date(now.getTime() + resumeSeconds * 1000);

    // Lot and auction deadlines are always set to the same instant.
    const reopened = await tx.auctionLot.updateMany({
      where: { id: lot.id, status: LotStatus.IN_AUCTION },
      data: { timerEndsAt: newDeadline },
    });
    if (reopened.count !== 1) {
      throw new AuctionStateError('Cannot resume: the current lot changed while resuming. Please retry.');
    }

    const updated = await tx.auction.update({
      where: { roomId },
      data: {
        status: AuctionStatus.LOT_ACTIVE,
        isPaused: false,
        pausedAt: null,
        remainingSeconds: null,
        timerEndsAt: newDeadline,
        version: { increment: 1 },
      },
    });

    await tx.auctionEvent.create({
      data: {
        roomId,
        auctionId: auction.id,
        type: AuctionEventType.AUCTION_RESUMED,
        details: { resumedBy: adminUserId, deadline: newDeadline.toISOString() },
        timestamp: now,
      },
    });

    return updated;
  });
}

/**
 * Why an auction ended early: the admin, a unanimous "Stop Auction" vote of the connected
 * teams, or every connected team having a full squad.
 */
export type AuctionEndReason = 'ADMIN' | 'VOTE' | 'FULL_SQUADS';

/** Refusal for ending the auction by hand (the admin's End Auction route and socket event). */
export const AUCTION_ENDS_ON_ITS_OWN =
  "The auction ends on its own when the players run out, when no team can afford any player left or every team's squad is full, or when all teams vote to stop it. It cannot be ended by hand.";

/** Refusal for starting the auction by hand (the admin's Start Auction route and socket event). */
export const AUCTION_STARTS_ON_ITS_OWN =
  'The auction starts on its own when every franchise is ready, or when its countdown ends. It cannot be started by hand.';

/**
 * Ends the auction early: the teams' unanimous Stop vote, or every connected team having a full
 * squad (the admin can no longer end it by hand).
 * Finalizes any active lot, completes active round, marks auction completed,
 * transitions room to TRADING, and preserves unsold players in UNSOLD status.
 */
export async function endAuction(roomId: string, adminUserId: string, endedBy: AuctionEndReason = 'ADMIN') {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new AuctionStateError('Room not found.');
  if (room.adminId !== adminUserId) {
    throw new AuctionStateError('Only room administrator can end the auction.');
  }

  return await prisma.$transaction(async (tx) => {
    // Lock order shared with advanceAuction / finalizeCurrentLot: Room -> Lot -> Team -> Auction
    // FOR NO KEY UPDATE still serializes closers (it conflicts with itself and FOR UPDATE)
    // but not with FOR KEY SHARE, which placeBid's AuctionEvent FK check takes on Room
    // while holding the lot lock. FOR UPDATE here deadlocked (40P01) with in-flight bids.
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;

    const auction = await tx.auction.findUnique({ where: { roomId } });
    if (!auction) throw new AuctionStateError('Auction record not found.');

    if (auction.status === AuctionStatus.AUCTION_COMPLETED) {
      return { alreadyCompleted: true, auction };
    }

    const now = new Date();

    // 1. Close the active lot (and any other lot still IN_AUCTION) through the single
    //    sale routine. The admin is ending now, so the timer does not need to have expired.
    if (auction.currentLotId) {
      await closeLotInTransaction(tx, roomId, auction.currentLotId, {
        requireExpired: false,
        source: 'ADMIN_END',
      });
    }

    const remainingActiveLots = await tx.auctionLot.findMany({
      where: { roomId, status: LotStatus.IN_AUCTION },
      select: { id: true },
    });
    for (const activeLot of remainingActiveLots) {
      await closeLotInTransaction(tx, roomId, activeLot.id, { requireExpired: false, source: 'ADMIN_END' });
    }

    // 2. Complete current round if active
    const currentRound = await tx.auctionRound.findFirst({
      where: { roomId, roundNumber: auction.currentRoundNumber },
    });
    if (currentRound && currentRound.status !== RoundStatus.COMPLETED) {
      await tx.auctionRound.update({
        where: { id: currentRound.id },
        data: { status: RoundStatus.COMPLETED },
      });
      await tx.auctionEvent.create({
        data: {
          roomId,
          auctionId: auction.id,
          type: AuctionEventType.ROUND_COMPLETED,
          details: { roundNumber: auction.currentRoundNumber, endedByAdmin: endedBy === 'ADMIN', endedBy },
          timestamp: now,
        },
      });
    }

    // 3. Mark remaining never-presented (UPCOMING) lots as UNSOLD.
    //    Every IN_AUCTION lot was already closed above through closeLotInTransaction.
    await tx.auctionLot.updateMany({
      where: {
        roomId,
        status: LotStatus.UPCOMING,
      },
      data: { status: LotStatus.UNSOLD },
    });

    // Ensure any players not purchased maintain status UNSOLD
    const purchases = await tx.playerPurchase.findMany({
      where: { roomId },
      select: { playerId: true },
    });
    const purchasedPlayerIds = new Set(purchases.map((p) => p.playerId));

    await tx.roomAuctionPlayer.updateMany({
      where: {
        roomId,
        status: 'CURRENT',
        playerId: { notIn: Array.from(purchasedPlayerIds) },
      },
      data: { status: 'UNSOLD' },
    });

    // 4. Update Auction record to AUCTION_COMPLETED
    const completedAuction = await tx.auction.update({
      where: { roomId },
      data: {
        status: AuctionStatus.AUCTION_COMPLETED,
        currentLotId: null,
        timerEndsAt: null,
        isPaused: false,
        remainingSeconds: null,
        version: { increment: 1 },
      },
    });

    // 5. Update Room to TRADING
    await tx.room.update({
      where: { id: roomId },
      data: { status: RoomStatus.TRADING },
    });

    // 6. Record AUCTION_COMPLETED event
    await tx.auctionEvent.create({
      data: {
        roomId,
        auctionId: auction.id,
        type: AuctionEventType.AUCTION_COMPLETED,
        details: { endedByAdmin: endedBy === 'ADMIN', endedBy, adminUserId, completedAt: now.toISOString() },
        timestamp: now,
      },
    });

    return { alreadyCompleted: false, auction: completedAuction };
  });
}

/**
 * Who/what is closing a lot. Recorded on the sale/unsold audit event.
 */
export type LotCloseSource =
  | 'TIMER'
  | 'RECOVERY'
  | 'ADVANCE'
  | 'ADMIN_END'
  | 'STRAY_LOT_CLEANUP'
  | 'ADMIN_SKIP'
  | 'SKIP_VOTES'
  | 'NOBODY_CAN_OUTBID'
  | 'NOBODY_CAN_AFFORD'
  | 'DIRECT';

export interface CloseLotOptions {
  /**
   * When true the lot is only closed if its (locked, freshly read) timer has
   * expired. If a bid extended the timer in the meantime, nothing is changed and
   * NOT_EXPIRED is returned. When false the lot is closed immediately (admin end,
   * explicit service calls).
   */
  requireExpired: boolean;
  source: LotCloseSource;
  /**
   * Admin skip: close the lot as UNSOLD even if bids exist. Nobody is charged; the bids
   * stay in history and the player becomes eligible to return in an unsold round.
   */
  skip?: boolean;
}

/** Starting price for every lot in an admin clearance round. */
export const CLEARANCE_ROUND_START_PRICE = 0.5;

export type LotCloseOutcome =
  | {
      status: 'SOLD';
      alreadyClosed: boolean;
      lot: any;
      winningTeamId: string;
      winningTeamName: string;
      winningPrice: number;
      player: ReturnType<typeof toScoutingPlayerDto>;
    }
  | {
      status: 'UNSOLD';
      alreadyClosed: boolean;
      lot: any;
      player: ReturnType<typeof toScoutingPlayerDto>;
    }
  | {
      status: 'NOT_EXPIRED';
      alreadyClosed: false;
      lot: any;
      player: ReturnType<typeof toScoutingPlayerDto>;
    };

/**
 * THE single implementation that closes an auction lot (SOLD or UNSOLD).
 * Every path (timer, recovery, admin advance, admin end, stray-lot cleanup)
 * calls this inside its own Prisma transaction, so a player can never be marked
 * SOLD unless the complete purchase succeeds; any failure rolls everything back.
 *
 * Locking: the lot row is locked with SELECT ... FOR UPDATE — the same lock
 * placeBid takes — so bids and closing are serialized. After the lock is held the
 * lot is re-read, so the winner/price are the authoritative committed values and a
 * bid that arrives later sees the lot as closed and is rejected.
 * Callers lock the Room row first (lock order Room -> Lot -> Team -> Auction).
 */
export async function closeLotInTransaction(
  tx: Prisma.TransactionClient,
  roomId: string,
  lotId: string,
  options: CloseLotOptions
): Promise<LotCloseOutcome | null> {
  // 1. Lock the lot against concurrent bids / concurrent closing.
  await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${lotId} FOR UPDATE`;

  const lot = await tx.auctionLot.findUnique({
    where: { id: lotId },
    include: { player: true },
  });
  if (!lot) return null;
  if (lot.roomId !== roomId) {
    throw new AuctionStateError('Lot does not belong to this auction room.');
  }

  const player = toScoutingPlayerDto(lot.player);

  // Idempotency: a lot that is already closed is never processed again.
  if (lot.status === LotStatus.SOLD) {
    const team = lot.soldToTeamId
      ? await tx.team.findUnique({ where: { id: lot.soldToTeamId }, select: { name: true } })
      : null;
    return {
      status: 'SOLD',
      alreadyClosed: true,
      lot,
      winningTeamId: lot.soldToTeamId!,
      winningTeamName: team?.name ?? '',
      winningPrice: lot.soldPrice ?? lot.currentPrice,
      player,
    };
  }
  if (lot.status === LotStatus.UNSOLD) {
    return { status: 'UNSOLD', alreadyClosed: true, lot, player };
  }
  if (lot.status !== LotStatus.IN_AUCTION) {
    throw new AuctionStateError(`Lot cannot be closed from status ${lot.status}.`);
  }

  const now = new Date();
  if (options.requireExpired && lot.timerEndsAt && lot.timerEndsAt.getTime() > now.getTime()) {
    // Anti-sniping (or resume) moved the deadline: the lot is still live.
    return { status: 'NOT_EXPIRED', alreadyClosed: false, lot, player };
  }

  const auction = await tx.auction.findUnique({ where: { roomId } });
  if (!auction) {
    throw new AuctionStateError('Auction record not found.');
  }
  const isCurrentLot = auction.currentLotId === lot.id;

  // A paused current lot is live, not expired: its own deadline keeps passing during the
  // pause, so automatic closes (timer, recovery, advance) must not treat it as finished.
  // Only an explicit forced close (ending the auction) may close it while paused.
  if (
    options.requireExpired &&
    isCurrentLot &&
    (auction.isPaused || auction.status === AuctionStatus.AUCTION_PAUSED)
  ) {
    return { status: 'NOT_EXPIRED', alreadyClosed: false, lot, player };
  }

  // 2. Authoritative winning bid: the highest accepted bid on this lot.
  const highestBid = await tx.bid.findFirst({
    where: { lotId: lot.id },
    orderBy: [{ amount: 'desc' }, { timestamp: 'desc' }],
  });

  if (options.skip || (!highestBid && !lot.currentWinningTeamId)) {
    // ---------- No valid bid, or admin skip: UNSOLD ----------
    const discardedBids = options.skip ? await tx.bid.count({ where: { lotId: lot.id } }) : 0;
    const closed = await tx.auctionLot.updateMany({
      where: { id: lot.id, status: LotStatus.IN_AUCTION, version: lot.version },
      data: { status: LotStatus.UNSOLD, version: { increment: 1 } },
    });
    if (closed.count !== 1) {
      throw new AuctionStateError('Lot was modified concurrently while closing; no changes were made.');
    }

    await tx.roomAuctionPlayer.updateMany({
      where: { roomId, playerId: lot.playerId },
      data: { status: 'UNSOLD' },
    });

    await tx.auctionEvent.create({
      data: {
        roomId,
        auctionId: auction.id,
        type: AuctionEventType.PLAYER_UNSOLD,
        playerId: lot.playerId,
        amount: lot.basePrice,
        details: {
          lotId: lot.id,
          playerName: lot.player.name,
          basePrice: lot.basePrice,
          closedBy: options.source,
          ...(options.skip ? { skippedByAdmin: true, discardedBids } : {}),
        },
        timestamp: now,
      },
    });

    if (isCurrentLot) {
      await tx.auction.update({
        where: { roomId },
        data: { status: AuctionStatus.LOT_UNSOLD, version: { increment: 1 } },
      });
    }

    const updatedLot = await tx.auctionLot.findUnique({ where: { id: lot.id }, include: { player: true } });
    return { status: 'UNSOLD', alreadyClosed: false, lot: updatedLot, player };
  }

  // ---------- Winning bid: SOLD ----------
  // 3. Verify the lot state agrees with the bid ledger.
  if (!highestBid || !lot.currentWinningTeamId) {
    throw new AuctionStateError('Lot bid state is inconsistent (winner without bid, or bid without winner); sale aborted.');
  }
  if (highestBid.teamId !== lot.currentWinningTeamId || highestBid.amount !== lot.currentPrice) {
    throw new AuctionStateError('Lot winner does not match the highest accepted bid; sale aborted.');
  }

  const winningTeamId = lot.currentWinningTeamId;
  const winningPrice = lot.currentPrice;
  if (!(winningPrice > 0) || !Number.isFinite(winningPrice)) {
    throw new AuctionStateError('Winning price is invalid; sale aborted.');
  }

  // 4. Lock and verify the winning team and bidder.
  await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${winningTeamId} FOR UPDATE`;
  const team = await tx.team.findUnique({ where: { id: winningTeamId } });
  if (!team || team.roomId !== roomId) {
    throw new AuctionStateError('Winning team not found in this room; sale aborted.');
  }

  const bidderMembership = await tx.teamMember.findUnique({
    where: { teamId_userId: { teamId: winningTeamId, userId: highestBid.userId } },
    select: { id: true },
  });
  if (!bidderMembership) {
    throw new AuctionStateError('Winning bidder is no longer a member of the winning team; sale aborted.');
  }

  // 5. Verify purse and player ownership before any write.
  if (team.purse + 1e-9 < winningPrice) {
    throw new AuctionStateError(
      `Insufficient purse: ${team.name} has $${team.purse.toFixed(2)}M but the winning bid is $${winningPrice.toFixed(2)}M; sale aborted.`
    );
  }

  const existingPurchase = await tx.playerPurchase.findUnique({
    where: { roomId_playerId: { roomId, playerId: lot.playerId } },
    select: { id: true },
  });
  if (existingPurchase) {
    throw new AuctionStateError('This player has already been purchased in this room; sale aborted.');
  }

  // 6. Deduct purse (guarded so a concurrent change can never push it below zero).
  const debited = await tx.team.updateMany({
    where: { id: winningTeamId, purse: { gte: winningPrice - 1e-9 } },
    data: { purse: { decrement: winningPrice } },
  });
  if (debited.count !== 1) {
    throw new AuctionStateError('Purse deduction failed; sale aborted.');
  }
  const updatedTeam = await tx.team.findUniqueOrThrow({ where: { id: winningTeamId } });

  // 7. Purchase, squad and ledger records.
  await tx.playerPurchase.create({
    data: {
      roomId,
      teamId: winningTeamId,
      playerId: lot.playerId,
      price: winningPrice,
      roundNumber: auction.currentRoundNumber,
      purchasedAt: now,
    },
  });

  await tx.squad.create({
    data: {
      teamId: winningTeamId,
      playerId: lot.playerId,
      purchasePrice: winningPrice,
      acquiredVia: 'AUCTION',
      acquiredAt: now,
    },
  });

  await tx.teamPurseTransaction.create({
    data: {
      teamId: winningTeamId,
      roomId,
      amount: -winningPrice,
      balanceAfter: updatedTeam.purse,
      reason: `AUCTION_PURCHASE: ${lot.player.name} (${winningPrice}M)`,
      referenceId: lot.id,
      createdAt: now,
    },
  });

  // 8. Lot and pool statuses (optimistic version guard on top of the row lock).
  const sold = await tx.auctionLot.updateMany({
    where: { id: lot.id, status: LotStatus.IN_AUCTION, version: lot.version },
    data: {
      status: LotStatus.SOLD,
      soldToTeamId: winningTeamId,
      soldPrice: winningPrice,
      version: { increment: 1 },
    },
  });
  if (sold.count !== 1) {
    throw new AuctionStateError('Lot was modified concurrently while selling; sale rolled back.');
  }

  await tx.roomAuctionPlayer.updateMany({
    where: { roomId, playerId: lot.playerId },
    data: { status: 'SOLD' },
  });

  // 9. Audit event.
  await tx.auctionEvent.create({
    data: {
      roomId,
      auctionId: auction.id,
      type: AuctionEventType.PLAYER_SOLD,
      playerId: lot.playerId,
      teamId: winningTeamId,
      userId: highestBid.userId,
      amount: winningPrice,
      details: {
        lotId: lot.id,
        playerName: lot.player.name,
        teamName: team.name,
        finalPrice: winningPrice,
        bidId: highestBid.id,
        closedBy: options.source,
      },
      timestamp: now,
    },
  });

  // 10. Auction state transition (only when this is the auction's current lot).
  if (isCurrentLot) {
    await tx.auction.update({
      where: { roomId },
      data: { status: AuctionStatus.LOT_SOLD, version: { increment: 1 } },
    });
  }

  const updatedLot = await tx.auctionLot.findUnique({ where: { id: lot.id }, include: { player: true } });
  return {
    status: 'SOLD',
    alreadyClosed: false,
    lot: updatedLot,
    winningTeamId,
    winningTeamName: team.name,
    winningPrice,
    player,
  };
}

export type FinalizeLotResult = {
  lot: any;
  isSold: boolean;
  /** True when the lot had already been closed by another path (no changes made). */
  alreadyClosed: boolean;
  /** True when the timer was extended and the lot is still live (no changes made). */
  notExpired: boolean;
  winningTeamId?: string;
  winningTeamName?: string;
  winningPrice?: number;
  player: ReturnType<typeof toScoutingPlayerDto>;
};

/**
 * Finalizes the auction's current lot (SOLD or UNSOLD) via closeLotInTransaction.
 * - requireExpired: false (default) closes immediately (explicit service calls).
 * - requireExpired: true is used by the timer and recovery: if a bid extended the
 *   deadline, nothing changes and `notExpired` is returned.
 * - closeIf: closes the player now (skip votes, or no other team could place the next bid):
 *   sold to `leader`, the team holding the highest bid, or unsold when `leader` is null (nobody
 *   has bid). Nothing changes (null) unless that lot is still live and its highest bid is still
 *   `leader`'s (still nobody's).
 */
export async function finalizeCurrentLot(
  roomId: string,
  options: { requireExpired?: boolean; source?: LotCloseSource; closeIf?: { lotId: string; leader: string | null } } = {}
): Promise<FinalizeLotResult | null> {
  return await prisma.$transaction(async (tx) => {
    // Same lock order as advanceAuction / endAuction: Room -> Lot -> Team -> Auction
    // FOR NO KEY UPDATE still serializes closers (it conflicts with itself and FOR UPDATE)
    // but not with FOR KEY SHARE, which placeBid's AuctionEvent FK check takes on Room
    // while holding the lot lock. FOR UPDATE here deadlocked (40P01) with in-flight bids.
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;

    const auction = await tx.auction.findUnique({ where: { roomId } });
    if (!auction || !auction.currentLotId) {
      return null;
    }
    if (options.closeIf) {
      const { lotId, leader } = options.closeIf;
      if (auction.currentLotId !== lotId || auction.status !== AuctionStatus.LOT_ACTIVE || auction.isPaused) return null;
      // The lock placeBid takes: a bid lands either before this check or after the close (refused).
      await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${lotId} FOR UPDATE`;
      const lot = await tx.auctionLot.findUnique({ where: { id: lotId }, select: { status: true, currentWinningTeamId: true } });
      if (lot?.status !== LotStatus.IN_AUCTION || lot.currentWinningTeamId !== leader) return null;
    }

    const outcome = await closeLotInTransaction(tx, roomId, auction.currentLotId, {
      requireExpired: options.requireExpired ?? false,
      source: options.source ?? 'DIRECT',
    });
    if (!outcome) return null;

    if (outcome.status === 'SOLD') {
      return {
        lot: outcome.lot,
        isSold: true,
        alreadyClosed: outcome.alreadyClosed,
        notExpired: false,
        winningTeamId: outcome.winningTeamId,
        winningTeamName: outcome.winningTeamName,
        winningPrice: outcome.winningPrice,
        player: outcome.player,
      };
    }

    return {
      lot: outcome.lot,
      isSold: false,
      alreadyClosed: outcome.alreadyClosed,
      notExpired: outcome.status === 'NOT_EXPIRED',
      player: outcome.player,
    };
  });
}

export type AdvanceResult =
  | { type: 'NEXT_LOT'; lot: any; roundNumber: number }
  | { type: 'NEXT_ROUND'; round: any; lot: any; roundNumber: number }
  | { type: 'UNSOLD_ROUND'; round: any; lot: any; roundNumber: number }
  | { type: 'AUCTION_COMPLETED' };

/**
 * Advances to the next lot or round in the auction sequence.
 * Uses row-level PostgreSQL locks and idempotent guards to protect against concurrent round advances.
 */
export interface AdvanceOptions {
  /**
   * Admin Skip / Next Lot: close the running current lot immediately as UNSOLD (bids are
   * discarded, nobody is charged), then present the next lot. Without it, a lot whose
   * timer is still running is left untouched (timer/recovery behaviour).
   */
  skipCurrentLot?: boolean;
  /**
   * Admin clearance round: when an unsold-player round is created, every lot starts at
   * CLEARANCE_ROUND_START_PRICE. Allowed even if unsold returns are disabled or the
   * auction was ended by the admin.
   */
  clearanceRound?: boolean;
  /**
   * The admin explicitly asked to re-offer unsold players (Resume unsold / clearance).
   * Always starts a new round, even when the leftovers had stopped selling.
   */
  adminResume?: boolean;
  /**
   * Skip votes: skip only while this lot is still the current one. The lot timer may have
   * moved on to the next player meanwhile, and nobody voted to skip that one.
   */
  expectedLotId?: string;
  /**
   * Skip votes: close the player unsold only while nobody has bid on him. A bid that landed
   * meanwhile is never thrown away: nothing changes, and the votes sell him to the bidder.
   */
  unlessBid?: boolean;
}

/**
 * True when re-offering the unsold players can only repeat the round that just ended:
 * that round was itself a re-offer of unsold players, nothing in it sold, and no player
 * can ever be offered any cheaper (legacy prices never change; auction-mode re-offers already
 * open at the minimum price). Without this the timer would cycle those players forever.
 */
async function leftoversStoppedSelling(
  tx: Prisma.TransactionClient,
  roomId: string,
  finishedRoundNumber: number,
  unsoldPool: Array<{ playerId: string; basePriceSnapshot: number }>,
  auctionMode: string | null
): Promise<boolean> {
  const finished = await tx.auctionRound.findUnique({
    where: { roomId_roundNumber: { roomId, roundNumber: finishedRoundNumber } },
    include: { lots: true },
  });
  if (!finished || finished.lots.length === 0) return false;
  if (!finished.lots.every((l) => l.isReintroduced)) return false;
  if (finished.lots.some((l) => l.status === LotStatus.SOLD)) return false;
  const lastPrice = new Map(finished.lots.map((l) => [l.playerId, l.basePrice]));
  for (const ap of unsoldPool) {
    const last = lastPrice.get(ap.playerId);
    if (last === undefined) return false; // not offered in that round: offer it
    // The cheapest this player can ever be offered at again.
    const floor = auctionMode ? UNSOLD_RETURN_PRICE : ap.basePriceSnapshot;
    if (floor < last - 1e-9) return false; // can still get cheaper: worth another round
  }
  return true;
}

/**
 * True when no team can buy any player still in the auction, at any price he can still be
 * offered at: each team's squad is full, or it has less money than the cheapest such price
 * (auction-mode re-offers open at the minimum price, legacy re-offers keep the player's
 * price, a lot already scheduled opens at its own price). Nothing can sell any more,
 * so presenting the players again would only run lots nobody can bid on.
 */
async function noTeamCanBuyAnyRemainingPlayer(
  tx: Prisma.TransactionClient,
  roomId: string,
  settings: { auctionMode: string | null; maxPlayers: number; squadSize: number }
): Promise<boolean> {
  const teams = await tx.team.findMany({
    where: { roomId },
    select: { purse: true, _count: { select: { squad: true } } },
  });
  if (teams.length === 0) return false;
  const purchases = await tx.playerPurchase.findMany({ where: { roomId }, select: { playerId: true } });
  const remaining = await tx.roomAuctionPlayer.aggregate({
    where: { roomId, playerId: { notIn: purchases.map((p) => p.playerId) } },
    _min: { basePriceSnapshot: true },
  });
  const cheapestSnapshot = remaining._min.basePriceSnapshot;
  if (cheapestSnapshot === null) return false; // nobody left: the auction ends anyway
  const scheduled = await tx.auctionLot.aggregate({
    where: { roomId, status: LotStatus.UPCOMING },
    _min: { basePrice: true },
  });
  const cheapest = Math.min(
    settings.auctionMode ? UNSOLD_RETURN_PRICE : cheapestSnapshot,
    scheduled._min.basePrice ?? Infinity
  );
  // Bids stop at the maximum squad size in auction-mode rooms, at the squad target in legacy rooms.
  const fullAt = settings.auctionMode ? settings.maxPlayers : settings.squadSize;
  return teams.every((t) => t._count.squad >= fullAt || t.purse < cheapest - 1e-9);
}

export async function advanceAuction(roomId: string, options: AdvanceOptions = {}): Promise<AdvanceResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      // Row lock on Room record to serialize concurrent advance requests
      // FOR NO KEY UPDATE still serializes closers (it conflicts with itself and FOR UPDATE)
      // but not with FOR KEY SHARE, which placeBid's AuctionEvent FK check takes on Room
      // while holding the lot lock. FOR UPDATE here deadlocked (40P01) with in-flight bids.
      await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;

      const room = await tx.room.findUnique({
        where: { id: roomId },
        include: { settings: true },
      });

      if (!room || !room.settings) {
        throw new AuctionStateError('Room or settings not found.');
      }

      const auction = await tx.auction.findUnique({ where: { roomId } });
      if (!auction) {
        throw new AuctionStateError('Auction record not found.');
      }
      // Phases only move forward: once the auction has ended, the room is in trading or
      // later, and no skip, unsold or clearance round can take it back to the auction.
      if (auction.status === AuctionStatus.AUCTION_COMPLETED) {
        // A lot timer or recovery pass arriving after the end: nothing left to do.
        if (!options.skipCurrentLot && !options.adminResume && !options.clearanceRound) {
          return { type: 'AUCTION_COMPLETED' };
        }
        throw new AuctionStateError('The auction has ended and cannot be reopened.');
      }
      if (options.expectedLotId && auction.currentLotId !== options.expectedLotId) {
        throw new AuctionStateError('The player on the block has already changed.');
      }

      // Next Lot (and every other advance) is refused while the paused current lot is still
      // open: nobody can bid during a pause, so closing it would end it at its paused price.
      // If the paused auction's current lot has ALREADY closed (state left by pre-fix data),
      // nothing is closed here, so advancing is the safe way to continue: activating the
      // next lot clears the pause flags.
      if (auction.isPaused || auction.status === AuctionStatus.AUCTION_PAUSED) {
        if (auction.currentLotId) {
          await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${auction.currentLotId} FOR UPDATE`;
          const pausedLot = await tx.auctionLot.findUnique({
            where: { id: auction.currentLotId },
            select: { status: true },
          });
          if (pausedLot && pausedLot.status !== LotStatus.SOLD && pausedLot.status !== LotStatus.UNSOLD) {
            throw new AuctionPausedError();
          }
        }
      }

      const now = new Date();
      const countdown = room.settings.baseCountdownSeconds;
      const deadline = new Date(now.getTime() + countdown * 1000);

      // 1. Look for next UPCOMING lot in current round
      const currentRound = await tx.auctionRound.findFirst({
        where: { roomId, roundNumber: auction.currentRoundNumber },
        include: {
          lots: {
            where: { status: LotStatus.UPCOMING },
            orderBy: { lotOrder: 'asc' },
            include: { player: true },
          },
        },
      });

      // Check if current round has an active lot that is still running
      if (currentRound && auction.currentLotId) {
        const activeLot = await tx.auctionLot.findUnique({
          where: { id: auction.currentLotId },
          include: { player: true },
        });

        if (activeLot && activeLot.roundId === currentRound.id && activeLot.status === LotStatus.IN_AUCTION) {
          if (options.skipCurrentLot) {
            if (options.unlessBid) {
              // The lock placeBid takes: a bid lands either before this check or after the close (refused).
              await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${activeLot.id} FOR UPDATE`;
              const bidOn = await tx.auctionLot.findUnique({
                where: { id: activeLot.id },
                select: { currentWinningTeamId: true },
              });
              if (bidOn?.currentWinningTeamId) throw new AuctionStateError('A team has bid on this player.');
            }
            // Admin skip: end bidding now and mark the player UNSOLD (no sale, even with
            // bids), through the single locked closing routine. Then continue below to
            // present the next lot.
            await closeLotInTransaction(tx, roomId, activeLot.id, {
              requireExpired: false,
              source: 'ADMIN_SKIP',
              skip: true,
            });
          }

          const closeOutcome = options.skipCurrentLot
            ? null
            : activeLot.timerEndsAt && activeLot.timerEndsAt > now
              ? ('RUNNING' as const)
              : // Expired but not yet processed: close it through the single, locked
                // sale routine (full purchase + purse + squad + ledger, or UNSOLD).
                await closeLotInTransaction(tx, roomId, activeLot.id, {
                  requireExpired: true,
                  source: 'ADVANCE',
                });

          if (closeOutcome === 'RUNNING') {
            // Lot was just activated (or is actively running) - return idempotently
            return {
              type: 'NEXT_LOT',
              lot: activeLot,
              roundNumber: auction.currentRoundNumber,
            };
          }

          if (closeOutcome?.status === 'NOT_EXPIRED') {
            // A bid extended the timer (anti-sniping) while we waited for the lock.
            const stillActive = await tx.auctionLot.findUnique({
              where: { id: activeLot.id },
              include: { player: true },
            });
            return {
              type: 'NEXT_LOT',
              lot: stillActive,
              roundNumber: auction.currentRoundNumber,
            };
          }
        }
      }

      // Any other lot left IN_AUCTION in this round is closed through the same
      // routine, so a lot with bids is sold properly instead of being discarded.
      if (currentRound) {
        const strayActiveLots = await tx.auctionLot.findMany({
          where: {
            roomId,
            roundId: currentRound.id,
            status: LotStatus.IN_AUCTION,
            id: { not: auction.currentLotId || '' },
          },
          select: { id: true },
        });
        for (const stray of strayActiveLots) {
          await closeLotInTransaction(tx, roomId, stray.id, { requireExpired: false, source: 'STRAY_LOT_CLEANUP' });
        }
      }

      // No team can buy any player left, at any price: the auction ends now instead of
      // presenting players nobody can bid on. (An admin's explicit re-offer still runs.)
      const nobodyCanBuy =
        !options.adminResume &&
        !options.clearanceRound &&
        (await noTeamCanBuyAnyRemainingPlayer(tx, roomId, room.settings));

      if (!nobodyCanBuy && currentRound && currentRound.lots.length > 0) {
        const nextLot = currentRound.lots[0];

        // Activate lot
        await tx.auctionLot.update({
          where: { id: nextLot.id },
          data: {
            status: LotStatus.IN_AUCTION,
            timerEndsAt: deadline,
          },
        });

        await tx.roomAuctionPlayer.updateMany({
          where: { roomId, playerId: nextLot.playerId },
          data: { status: 'CURRENT' },
        });

        await tx.auction.update({
          where: { roomId },
          data: {
            status: AuctionStatus.LOT_ACTIVE,
            currentLotId: nextLot.id,
            currentLotOrder: nextLot.lotOrder,
            currentHighestBid: null,
            currentHighestTeamId: null,
            currentHighestBidderId: null,
            timerEndsAt: deadline,
            // A newly activated lot never inherits pause state.
            isPaused: false,
            pausedAt: null,
            remainingSeconds: null,
            version: { increment: 1 },
          },
        });

        await tx.auctionEvent.create({
          data: {
            roomId,
            auctionId: auction.id,
            type: AuctionEventType.LOT_PRESENTED,
            playerId: nextLot.playerId,
            amount: nextLot.basePrice,
            details: {
              lotId: nextLot.id,
              playerName: nextLot.player.name,
              roundNumber: auction.currentRoundNumber,
            },
            timestamp: now,
          },
        });

        return { type: 'NEXT_LOT', lot: nextLot, roundNumber: auction.currentRoundNumber };
      }

      // 2. Current round finished - complete it
      if (currentRound && currentRound.status !== RoundStatus.COMPLETED) {
        await tx.auctionRound.update({
          where: { id: currentRound.id },
          data: { status: RoundStatus.COMPLETED },
        });

        await tx.auctionEvent.create({
          data: {
            roomId,
            auctionId: auction.id,
            type: AuctionEventType.ROUND_COMPLETED,
            details: { roundNumber: auction.currentRoundNumber },
            timestamp: now,
          },
        });
      }

      // Ensure any player in roomAuctionPlayer who has not been purchased has status UNSOLD
      const currentPurchases = await tx.playerPurchase.findMany({
        where: { roomId },
        select: { playerId: true },
      });
      const currentPurchasedIds = new Set(currentPurchases.map((p) => p.playerId));

      await tx.roomAuctionPlayer.updateMany({
        where: {
          roomId,
          status: 'CURRENT',
          playerId: { notIn: Array.from(currentPurchasedIds) },
        },
        data: { status: 'UNSOLD' },
      });

      // 3. Look for next scheduled round
      const nextRound = await tx.auctionRound.findFirst({
        where: {
          roomId,
          roundNumber: { gt: auction.currentRoundNumber },
          status: RoundStatus.PENDING,
        },
        orderBy: { roundNumber: 'asc' },
        include: {
          lots: {
            orderBy: { lotOrder: 'asc' },
            include: { player: true },
          },
        },
      });

      if (!nobodyCanBuy && nextRound && nextRound.lots.length > 0) {
        const firstLot = nextRound.lots[0];

        await tx.auctionRound.update({
          where: { id: nextRound.id },
          data: { status: RoundStatus.ACTIVE },
        });

        await tx.auctionLot.update({
          where: { id: firstLot.id },
          data: {
            status: LotStatus.IN_AUCTION,
            timerEndsAt: deadline,
          },
        });

        await tx.roomAuctionPlayer.updateMany({
          where: { roomId, playerId: firstLot.playerId },
          data: { status: 'CURRENT' },
        });

        await tx.auction.update({
          where: { roomId },
          data: {
            status: AuctionStatus.LOT_ACTIVE,
            currentRoundNumber: nextRound.roundNumber,
            currentLotId: firstLot.id,
            currentLotOrder: firstLot.lotOrder,
            currentHighestBid: null,
            currentHighestTeamId: null,
            currentHighestBidderId: null,
            timerEndsAt: deadline,
            // A newly activated lot never inherits pause state.
            isPaused: false,
            pausedAt: null,
            remainingSeconds: null,
            version: { increment: 1 },
          },
        });

        await tx.auctionEvent.create({
          data: {
            roomId,
            auctionId: auction.id,
            type: AuctionEventType.ROUND_STARTED,
            details: { roundNumber: nextRound.roundNumber },
            timestamp: now,
          },
        });

        await tx.auctionEvent.create({
          data: {
            roomId,
            auctionId: auction.id,
            type: AuctionEventType.LOT_PRESENTED,
            playerId: firstLot.playerId,
            amount: firstLot.basePrice,
            details: {
              lotId: firstLot.id,
              playerName: firstLot.player.name,
              roundNumber: nextRound.roundNumber,
            },
            timestamp: now,
          },
        });

        return { type: 'NEXT_ROUND', round: nextRound, lot: firstLot, roundNumber: nextRound.roundNumber };
      }

      // 4. Recurring Unsold Player Reintroduction (or an explicit admin clearance round)
      let leftoversStopped = false;
      if (!nobodyCanBuy && (room.settings.allowUnsoldReturn || options.clearanceRound)) {
        // Collect all players who are currently UNSOLD (or non-purchased) and have NOT been purchased in this room
        const purchases = await tx.playerPurchase.findMany({
          where: { roomId },
          select: { playerId: true },
        });
        const purchasedPlayerIds = new Set(purchases.map((p) => p.playerId));

        const unsoldPool = await tx.roomAuctionPlayer.findMany({
          where: {
            roomId,
            status: { in: ['UNSOLD', 'CURRENT'] },
            isEligibleForReintroduction: true,
            playerId: { notIn: Array.from(purchasedPlayerIds) },
          },
          include: { player: true },
          orderBy: { selectionOrder: 'asc' },
        });

        // Leftovers that stopped selling end the auction (below) instead of repeating
        // forever; an explicit admin resume or clearance round always re-offers them.
        leftoversStopped =
          unsoldPool.length > 0 &&
          !options.clearanceRound &&
          !options.adminResume &&
          (await leftoversStoppedSelling(tx, roomId, auction.currentRoundNumber, unsoldPool, room.settings.auctionMode));

        if (unsoldPool.length > 0 && !leftoversStopped) {
          // Determine next round number
          const maxRound = await tx.auctionRound.aggregate({
            where: { roomId },
            _max: { roundNumber: true },
          });

          const unsoldRoundNumber = (maxRound._max.roundNumber || 0) + 1;
          const existingRoundWithNum = await tx.auctionRound.findUnique({
            where: {
              roomId_roundNumber: {
                roomId,
                roundNumber: unsoldRoundNumber,
              },
            },
            include: {
              lots: {
                orderBy: { lotOrder: 'asc' },
                include: { player: true },
              },
            },
          });

          const unsoldRound =
            existingRoundWithNum ||
            (await tx.auctionRound.create({
              data: {
                roomId,
                roundNumber: unsoldRoundNumber,
                status: RoundStatus.ACTIVE,
              },
            }));

          const createdLots: any[] = [];
          for (let i = 0; i < unsoldPool.length; i++) {
            const ap = unsoldPool[i];

            // How many times this player has been offered before
            const previousLotCount = await tx.auctionLot.count({
              where: {
                roomId,
                playerId: ap.playerId,
                roundId: { not: unsoldRound.id },
              },
            });
            const appearanceCount = previousLotCount + 1;

            let lotStartingPrice = ap.basePriceSnapshot;
            if (options.clearanceRound) {
              // Clearance round: every remaining player starts at the minimum price so teams
              // that ran low on money can still complete their squads.
              lotStartingPrice = CLEARANCE_ROUND_START_PRICE;
            } else if (room.settings?.auctionMode) {
              // Rush / Financial Strategy: every re-offer opens at the minimum price, from the
              // player's first return on, whatever his own price.
              lotStartingPrice = UNSOLD_RETURN_PRICE;
            }

            const existingLot = await tx.auctionLot.findFirst({
              where: {
                roundId: unsoldRound.id,
                playerId: ap.playerId,
              },
              include: { player: true },
            });

            let lot = existingLot;
            if (existingLot) {
              if (i === 0) {
                lot = await tx.auctionLot.update({
                  where: { id: existingLot.id },
                  data: {
                    status: LotStatus.IN_AUCTION,
                    timerEndsAt: deadline,
                    basePrice: lotStartingPrice,
                    currentPrice: lotStartingPrice,
                    currentWinningTeamId: null,
                    appearanceCount,
                  },
                  include: { player: true },
                });
              }
            } else {
              lot = await tx.auctionLot.create({
                data: {
                  roundId: unsoldRound.id,
                  roomId,
                  playerId: ap.playerId,
                  lotOrder: i + 1,
                  status: i === 0 ? LotStatus.IN_AUCTION : LotStatus.UPCOMING,
                  basePrice: lotStartingPrice,
                  currentPrice: lotStartingPrice,
                  isReintroduced: true,
                  appearanceCount,
                  timerEndsAt: i === 0 ? deadline : null,
                },
                include: { player: true },
              });
            }
            createdLots.push(lot);
          }

          const firstUnsoldLot = createdLots[0];
          if (!firstUnsoldLot) {
            throw new AuctionStateError('No unsold lots created.');
          }

          await tx.auctionLot.update({
            where: { id: firstUnsoldLot.id },
            data: {
              status: LotStatus.IN_AUCTION,
              timerEndsAt: deadline,
            },
          });

          await tx.roomAuctionPlayer.updateMany({
            where: { roomId, playerId: firstUnsoldLot.playerId },
            data: { status: 'CURRENT' },
          });

          // Ensure any other unsold player is in UNSOLD status
          const otherPlayerIds = unsoldPool.slice(1).map((p) => p.playerId);
          if (otherPlayerIds.length > 0) {
            await tx.roomAuctionPlayer.updateMany({
              where: { roomId, playerId: { in: otherPlayerIds } },
              data: { status: 'UNSOLD' },
            });
          }

          await tx.auction.update({
            where: { roomId },
            data: {
              status: AuctionStatus.LOT_ACTIVE,
              currentRoundNumber: unsoldRoundNumber,
              currentLotId: firstUnsoldLot.id,
              currentLotOrder: firstUnsoldLot.lotOrder,
              currentHighestBid: null,
              currentHighestTeamId: null,
              currentHighestBidderId: null,
              timerEndsAt: deadline,
              // A newly activated lot never inherits pause state.
              isPaused: false,
              pausedAt: null,
              remainingSeconds: null,
              version: { increment: 1 },
            },
          });

          await tx.room.update({
            where: { id: roomId },
            data: { status: RoomStatus.AUCTION_ACTIVE },
          });

          await tx.auctionEvent.create({
            data: {
              roomId,
              auctionId: auction.id,
              type: AuctionEventType.ROUND_STARTED,
              details: {
                roundNumber: unsoldRoundNumber,
                isUnsoldRound: true,
                count: unsoldPool.length,
                ...(options.clearanceRound ? { isClearanceRound: true, startPrice: CLEARANCE_ROUND_START_PRICE } : {}),
              },
              timestamp: now,
            },
          });

          await tx.auctionEvent.create({
            data: {
              roomId,
              auctionId: auction.id,
              type: AuctionEventType.LOT_PRESENTED,
              playerId: firstUnsoldLot.playerId,
              amount: firstUnsoldLot.basePrice,
              details: {
                lotId: firstUnsoldLot.id,
                playerName: firstUnsoldLot.player.name,
                isReintroduced: true,
                roundNumber: unsoldRoundNumber,
              },
              timestamp: now,
            },
          });

          return {
            type: 'UNSOLD_ROUND',
            round: unsoldRound,
            lot: firstUnsoldLot,
            roundNumber: unsoldRoundNumber,
          };
        }
      }

      // 5. Complete Auction - reached when no eligible unsold players remain, the leftovers
      //    stopped selling, or no team can buy any player left
      if (nobodyCanBuy) {
        // Players never presented stay unsold, as when the teams vote to end the auction.
        await tx.auctionLot.updateMany({
          where: { roomId, status: LotStatus.UPCOMING },
          data: { status: LotStatus.UNSOLD },
        });
      }
      await tx.auction.update({
        where: { roomId },
        data: {
          status: AuctionStatus.AUCTION_COMPLETED,
          currentLotId: null,
          timerEndsAt: null,
          isPaused: false,
          remainingSeconds: null,
          version: { increment: 1 },
        },
      });

      await tx.room.update({
        where: { id: roomId },
        data: { status: RoomStatus.TRADING },
      });

      await tx.auctionEvent.create({
        data: {
          roomId,
          auctionId: auction.id,
          type: AuctionEventType.AUCTION_COMPLETED,
          details: nobodyCanBuy
            ? {
                completedAt: now.toISOString(),
                reason: 'No team can buy any player left: every squad is full or short of the cheapest price',
                noTeamCanAfford: true,
              }
            : leftoversStopped
              ? {
                  completedAt: now.toISOString(),
                  reason: 'Leftover players stopped selling: the last re-offer round sold nothing and their prices cannot drop further',
                  leftoversStoppedSelling: true,
                }
              : { completedAt: now.toISOString(), reason: 'All eligible players sold or no unsold players remaining' },
          timestamp: now,
        },
      });

      return { type: 'AUCTION_COMPLETED' };
    });
  } catch (error: any) {
    if (error?.code === 'P2002' || error.message?.includes('Unique constraint failed')) {
      const currentAuction = await prisma.auction.findUnique({ where: { roomId } });
      if (currentAuction && currentAuction.currentLotId) {
        const activeLot = await prisma.auctionLot.findUnique({
          where: { id: currentAuction.currentLotId },
          include: { player: true, round: true },
        });
        if (activeLot) {
          return {
            type: 'NEXT_LOT',
            lot: activeLot,
            roundNumber: currentAuction.currentRoundNumber,
          };
        }
      }
    }
    throw error;
  }
}

/** The player fields a snapshot shows for a squad or sale (not bios, career data or ratings). */
const SNAPSHOT_PLAYER_FIELDS = { id: true, name: true, primaryPosition: true, nationality: true, basePrice: true } as const;

/**
 * Returns a comprehensive, serialized real-time auction snapshot for clients.
 */
export async function getAuctionSnapshot(roomId: string, currentUserId?: string): Promise<AuctionSnapshot | null> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      settings: true,
      teams: {
        include: {
          captain: true,
          squad: {
            include: { player: { select: SNAPSHOT_PLAYER_FIELDS } },
          },
          purchases: {
            where: { roomId },
            orderBy: { purchasedAt: 'desc' },
            include: { player: { select: SNAPSHOT_PLAYER_FIELDS } },
          },
        },
      },
      auction: true,
      auctionRounds: {
        orderBy: { roundNumber: 'asc' },
      },
    },
  });

  if (!room || !room.settings) return null;

  const auction = room.auction;
  const now = new Date();

  // Current lot details
  let currentLot: CurrentLotInfo | null = null;
  if (auction && auction.currentLotId) {
    const lot = await prisma.auctionLot.findUnique({
      where: { id: auction.currentLotId },
      include: {
        player: true,
        currentWinningTeam: true,
        round: true,
      },
    });

    if (lot) {
      currentLot = {
        lotId: lot.id,
        lotOrder: lot.lotOrder,
        roundNumber: lot.round.roundNumber,
        roundId: lot.roundId,
        status: lot.status,
        basePrice: lot.basePrice,
        currentPrice: lot.currentPrice,
        currentWinningTeamId: lot.currentWinningTeamId,
        currentWinningTeamName: lot.currentWinningTeam?.name || null,
        timerEndsAt: lot.timerEndsAt ? lot.timerEndsAt.toISOString() : null,
        isReintroduced: lot.isReintroduced,
        appearanceCount: lot.appearanceCount ?? 1,
        player: toScoutingPlayerDto(lot.player),
      };
    }
  }

  // Highest bidder
  let highestBidder: AuctionSnapshot['highestBidder'] = null;
  if (auction?.currentHighestTeamId && auction?.currentHighestBidderId) {
    const team = room.teams.find((t) => t.id === auction.currentHighestTeamId);
    const user = await prisma.user.findUnique({
      where: { id: auction.currentHighestBidderId },
      select: { username: true },
    });
    if (team && user) {
      highestBidder = {
        teamId: team.id,
        teamName: team.name,
        userId: auction.currentHighestBidderId,
        username: user.username,
      };
    }
  }

  // Scoreboard calculation
  const maxSlots = room.settings.squadSize;
  // What each squad still needs for a legal eleven, completed from players still in the auction.
  const positionState = await loadRoomPositionState(prisma, roomId);
  const teams: AuctionTeamScoreboardItem[] = room.teams.map((t) => {
    const purchasedMap = new Map<string, PurchasedPlayerItem>();
    // Current ownership is the Squad table: a player bought by this team but later traded
    // away must not still be counted here (it now belongs to the other team's squad).
    const ownedPlayerIds = new Set(t.squad.map((s) => s.playerId));

    // 1. Players this team bought at auction and still owns (keeps price and round info)
    for (const p of t.purchases) {
      if (p.roomId === roomId && ownedPlayerIds.has(p.playerId) && !purchasedMap.has(p.playerId)) {
        const pos = p.player.primaryPosition;
        purchasedMap.set(p.playerId, {
          id: p.playerId,
          name: p.player.name,
          primaryPosition: pos,
          positionGroup: classifyPosition(pos),
          price: p.price,
          nationality: p.player.nationality || undefined,
          // Hidden ratings (overallRating / performanceCategory) are never broadcast.
          purchasedAt: p.purchasedAt.toISOString(),
          roundNumber: p.roundNumber,
        });
      }
    }

    // 2. Remaining squad entries (e.g. players received in trades)
    for (const s of t.squad) {
      if (!purchasedMap.has(s.playerId)) {
        const pos = s.player.primaryPosition;
        purchasedMap.set(s.playerId, {
          id: s.playerId,
          name: s.player.name,
          primaryPosition: pos,
          positionGroup: classifyPosition(pos),
          price: s.purchasePrice,
          nationality: s.player.nationality || undefined,
          purchasedAt: s.acquiredAt.toISOString(),
        });
      }
    }

    const purchasedPlayers = Array.from(purchasedMap.values());
    purchasedPlayers.sort((a, b) => {
      const tA = a.purchasedAt ? new Date(a.purchasedAt).getTime() : 0;
      const tB = b.purchasedAt ? new Date(b.purchasedAt).getTime() : 0;
      return tB - tA;
    });

    const totalSpent = Number(
      purchasedPlayers.reduce((sum, p) => sum + p.price, 0).toFixed(2)
    );

    const gkCount = purchasedPlayers.filter((p) => p.positionGroup === 'GK').length;
    const defCount = purchasedPlayers.filter((p) => p.positionGroup === 'DEF').length;
    const midCount = purchasedPlayers.filter((p) => p.positionGroup === 'MID').length;
    const attCount = purchasedPlayers.filter((p) => p.positionGroup === 'ATT').length;

    const lastPurchase = purchasedPlayers[0];

    return {
      teamId: t.id,
      teamName: t.name,
      captainUsername: t.captain.username,
      purse: t.purse,
      initialPurse: t.initialPurse,
      playersCount: purchasedPlayers.length,
      maxSlots,
      remainingSlots: Math.max(0, maxSlots - purchasedPlayers.length),
      totalSpent,
      positionCounts: {
        GK: gkCount,
        DEF: defCount,
        MID: midCount,
        ATT: attCount,
      },
      purchasedPlayers,
      lastPurchasedPlayer: lastPurchase
        ? {
            id: lastPurchase.id,
            name: lastPurchase.name,
            price: lastPurchase.price,
            position: lastPurchase.primaryPosition,
          }
        : null,
      squadNeeds: describeSquadNeeds(positionState.squads.get(t.id) ?? [], positionState.available),
    };
  });

  // Recent Bids
  let recentBids: BidItem[] = [];
  if (currentLot) {
    const bids = await prisma.bid.findMany({
      where: { lotId: currentLot.lotId },
      orderBy: { timestamp: 'desc' },
      take: 10,
      include: { team: true, user: true },
    });

    recentBids = bids.map((b) => ({
      id: b.id,
      lotId: b.lotId,
      teamId: b.teamId,
      teamName: b.team.name,
      userId: b.userId,
      username: b.user.username,
      amount: b.amount,
      timestamp: b.timestamp.toISOString(),
    }));
  }

  // Recent Sales & Unsold
  const recentEvents = await prisma.auctionEvent.findMany({
    where: {
      roomId,
      type: { in: [AuctionEventType.PLAYER_SOLD, AuctionEventType.PLAYER_UNSOLD] },
    },
    orderBy: { timestamp: 'desc' },
    take: 10,
  });

  const eventPlayerIds = recentEvents.flatMap((ev) => (ev.playerId ? [ev.playerId] : []));
  const eventPlayers = new Map(
    (await prisma.player.findMany({ where: { id: { in: eventPlayerIds } }, select: SNAPSHOT_PLAYER_FIELDS })).map(
      (p) => [p.id, p]
    )
  );

  const recentSales: SaleItem[] = [];
  for (const ev of recentEvents) {
    if (ev.playerId) {
      const p = eventPlayers.get(ev.playerId);
      let teamName: string | null = null;
      if (ev.teamId) {
        const tm = room.teams.find((t) => t.id === ev.teamId);
        teamName = tm ? tm.name : null;
      }

      if (p) {
        recentSales.push({
          lotId: (ev.details as any)?.lotId || '',
          playerId: p.id,
          playerName: p.name,
          playerPosition: p.primaryPosition,
          teamId: ev.teamId,
          teamName,
          price: ev.amount || p.basePrice,
          isSold: ev.type === AuctionEventType.PLAYER_SOLD,
          timestamp: ev.timestamp.toISOString(),
        });
      }
    }
  }

  // Timer Remaining
  let remainingSeconds = 0;
  if (auction?.isPaused && auction?.remainingSeconds) {
    remainingSeconds = auction.remainingSeconds;
  } else if (auction?.timerEndsAt) {
    remainingSeconds = Math.max(0, Math.ceil((auction.timerEndsAt.getTime() - now.getTime()) / 1000));
  }

  const settings: AuctionSettingsSnapshot = {
    initialPurse: room.settings.initialPurse,
    squadSize: room.settings.squadSize,
    minPlayers: room.settings.minPlayers,
    maxPlayers: room.settings.maxPlayers,
    playersPerRound: room.settings.playersPerRound,
    baseCountdownSeconds: room.settings.baseCountdownSeconds,
    bidIncrement: room.settings.bidIncrement,
    antiSnipingSeconds: room.settings.antiSnipingSeconds,
    antiSnipingExtensionSeconds: room.settings.antiSnipingExtensionSeconds,
    allowUnsoldReturn: room.settings.allowUnsoldReturn,
    tradingDurationMinutes: room.settings.tradingDurationMinutes,
    auctionMode: room.settings.auctionMode,
  };

  // Lots in the current round: all of them, and those still to come
  let remainingLotsInRound = 0;
  let lotsInRound = 0;
  if (currentLot) {
    [remainingLotsInRound, lotsInRound] = await Promise.all([
      prisma.auctionLot.count({
        where: {
          roundId: currentLot.roundId,
          status: LotStatus.UPCOMING,
        },
      }),
      prisma.auctionLot.count({ where: { roundId: currentLot.roundId } }),
    ]);
  }

  // Eligible unsold players count (players who were not purchased by any team in this room)
  const purchases = await prisma.playerPurchase.findMany({
    where: { roomId: room.id },
    select: { playerId: true },
  });
  const purchasedPlayerIds = new Set(purchases.map((p) => p.playerId));

  const unsoldPool = await prisma.roomAuctionPlayer.findMany({
    where: {
      roomId: room.id,
      status: { in: ['UNSOLD', 'CURRENT'] },
      isEligibleForReintroduction: true,
      playerId: { notIn: Array.from(purchasedPlayerIds) },
    },
    select: { playerId: true, status: true },
  });
  const eligibleUnsoldCount = unsoldPool.length;

  // Check if auction was explicitly terminated by admin
  const adminEndEvent = await prisma.auctionEvent.findFirst({
    where: {
      roomId: room.id,
      type: AuctionEventType.AUCTION_COMPLETED,
    },
    orderBy: { timestamp: 'desc' },
  });
  const auctionEndedByAdmin = Boolean((adminEndEvent?.details as any)?.endedByAdmin);

  // canResumeUnsold: previous round finished, unsold players remain, auction not explicitly
  // ended by admin, and the auction has not ended (a finished auction is never reopened).
  const canResumeUnsold =
    !currentLot &&
    remainingLotsInRound === 0 &&
    eligibleUnsoldCount > 0 &&
    !auctionEndedByAdmin &&
    auction?.status !== AuctionStatus.AUCTION_COMPLETED;

  const isCurrentUserAdmin = currentUserId ? currentUserId === room.adminId : undefined;

  // Calculate private team affordability for authenticated user
  let myAffordability: any = null;
  if (currentUserId) {
    const userTeam = await prisma.teamMember.findFirst({
      where: {
        userId: currentUserId,
        team: { roomId },
      },
      select: { teamId: true },
    });
    if (userTeam) {
      try {
        myAffordability = await calculateMaximumAffordableBid(
          prisma,
          roomId,
          userTeam.teamId,
          currentLot ? currentLot.player.id : null,
          Boolean(currentLot)
        );
      } catch {
        // Fallback gracefully if team calculations fail
        myAffordability = null;
      }
    }
  }

  return {
    roomId: room.id,
    roomCode: room.code,
    roomName: room.name,
    roomStatus: room.status,
    auctionStatus: auction?.status || AuctionStatus.READY,
    currentRoundNumber: auction?.currentRoundNumber || 1,
    totalRounds: room.auctionRounds.length || 1,
    currentLot,
    highestBid: auction?.currentHighestBid || null,
    highestBidder,
    timerEndsAt: auction?.timerEndsAt ? auction.timerEndsAt.toISOString() : null,
    remainingSeconds,
    isPaused: auction?.isPaused || false,
    version: auction?.version || 1,
    teams,
    recentBids,
    recentSales,
    settings,
    adminId: room.adminId,
    eligibleUnsoldCount,
    remainingLotsInRound,
    lotsInRound,
    canResumeUnsold,
    endedBecauseNoTeamCanAfford: Boolean((adminEndEvent?.details as any)?.noTeamCanAfford),
    isCurrentUserAdmin,
    myAffordability,
    serverNow: new Date().toISOString(),
    lotOpening: lotOpening(room.id, auction?.currentLotId),
  };
}
