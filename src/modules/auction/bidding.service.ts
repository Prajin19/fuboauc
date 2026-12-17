import { prisma } from '@/lib/prisma';
import { lotOpening } from './lot-opening.store';
import { AuctionStatus, LotStatus, RoomStatus, PlayerPosition, AuctionMode } from '@prisma/client';
import { PlaceBidInput, PlaceBidResult } from './types';
import { calculateUnsoldDiscountedPrice, UNSOLD_RETURN_PRICE } from '../players/rating-pricing';
import {
  cheapestCompletion,
  describePositions,
  loadRoomPositionState,
  MAX_GOALKEEPERS_PER_TEAM,
  positionRuleViolation,
  PricedPlayer,
} from '../squad/squad-positions';

export class ConcurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConcurrencyError';
  }
}

export class BiddingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BiddingValidationError';
  }
}

export interface AffordabilityCalculationResult {
  remainingPurse: number;
  purchasedCount: number;
  squadTarget: number;
  remainingSlots: number;
  reserveSlots: number;
  requiredReserve: number;
  spendableBudget: number;
  maxAffordableBid: number;
  warning?: string | null;
  insufficientPlayers: boolean;
  /**
   * Positions the reserve keeps money for: the cheapest players left in the auction who
   * complete a legal eleven. Empty when the count-based reserve was the larger one.
   */
  reservedForPositions: PlayerPosition[];
}

/**
 * Pool players nobody has bought yet, each with the price it will next be offered at
 * (in auction-mode rooms a player who went unsold comes back at the re-offer price; any other
 * player who already has lots is discounted per appearance).
 */
export async function availablePlayersWithPrices(
  client: any,
  roomId: string,
  mode: AuctionMode | null,
  excludePlayerIds: string[] = []
): Promise<PricedPlayer[]> {
  const purchases = await client.playerPurchase.findMany({ where: { roomId }, select: { playerId: true } });
  const excluded = purchases.map((p: any) => p.playerId).concat(excludePlayerIds);
  const pool = await client.roomAuctionPlayer.findMany({
    where: { roomId, playerId: { notIn: excluded } },
    select: {
      playerId: true,
      basePriceSnapshot: true,
      player: { select: { id: true, primaryPosition: true, secondaryPosition: true } },
    },
  });
  const lotCounts = new Map<string, number>();
  const wentUnsold = new Set<string>();
  if (mode) {
    const grouped = await client.auctionLot.groupBy({ by: ['playerId'], where: { roomId }, _count: { _all: true } });
    for (const g of grouped) lotCounts.set(g.playerId, g._count._all);
    const unsoldLots = await client.auctionLot.findMany({
      where: { roomId, status: LotStatus.UNSOLD },
      select: { playerId: true },
      distinct: ['playerId'],
    });
    for (const l of unsoldLots) wentUnsold.add(l.playerId);
  }
  return pool.map((ap: any) => {
    const lotCount = lotCounts.get(ap.playerId) ?? 0;
    return {
      id: ap.player.id,
      primaryPosition: ap.player.primaryPosition,
      secondaryPosition: ap.player.secondaryPosition,
      price:
        mode && wentUnsold.has(ap.playerId)
          ? UNSOLD_RETURN_PRICE
          : mode && lotCount > 0
            ? calculateUnsoldDiscountedPrice(ap.basePriceSnapshot, lotCount)
            : ap.basePriceSnapshot,
    };
  });
}

/**
 * Returns dynamic minimum increment based on current lot price and auction mode.
 * - Rush Auction:
 *   - < $5M: $0.5M
 *   - $5M–$15M: $1M
 *   - > $15M: $2M
 * - Financial Strategy:
 *   - < $5M: $0.5M
 *   - $5M–$15M: $1M
 *   - > $15M: $1.5M
 * - Legacy: fallback to room's configured bidIncrement (default 0.5)
 */
export function getDynamicBidIncrement(
  currentPrice: number,
  mode?: AuctionMode | null,
  fallbackIncrement: number = 0.5
): number {
  if (mode === 'RUSH') {
    if (currentPrice < 5.0) return 0.5;
    if (currentPrice <= 15.0) return 1.0;
    return 2.0;
  }

  if (mode === 'FINANCIAL_STRATEGY') {
    if (currentPrice < 5.0) return 0.5;
    if (currentPrice <= 15.0) return 1.0;
    return 1.5;
  }

  return fallbackIncrement;
}

/**
 * Calculates the server-authoritative Maximum Affordable Bid for a team.
 * Follows approved Option A for active lot bidding (reserve for slots remaining AFTER winning current player).
 * When no lot is specified (dashboard mode), reserve is calculated for all remaining empty slots.
 */
export async function calculateMaximumAffordableBid(
  tx: any,
  roomId: string,
  teamId: string,
  prospectivePlayerId?: string | null,
  isLotBidding: boolean = true
): Promise<AffordabilityCalculationResult> {
  const client = tx || prisma;

  // 1. Fetch Room Settings
  const room = await client.room.findUnique({
    where: { id: roomId },
    include: { settings: true },
  });

  if (!room || !room.settings) {
    throw new BiddingValidationError('Room settings not found.');
  }

  const settings = room.settings;
  const mode = settings.auctionMode;
  const squadTarget = settings.squadSize ?? 15;
  const minPlayers = settings.minPlayers ?? 11;

  // 2. Fetch Team and Squad
  const team = await client.team.findUnique({
    where: { id: teamId },
    include: {
      squad: {
        select: { playerId: true, player: { select: { id: true, primaryPosition: true, secondaryPosition: true } } },
      },
    },
  });

  if (!team) {
    throw new BiddingValidationError('Team not found.');
  }

  const remainingPurse = team.purse;
  const purchasedCount = team.squad.length;
  const remainingSlots = Math.max(0, squadTarget - purchasedCount);

  // 3. Determine protected target and reserve slots
  // Option A for active lot bidding: reserve for slots needed AFTER winning this player (+1)
  let protectedTarget = squadTarget;
  if (mode === 'RUSH') {
    protectedTarget = minPlayers; // Rush protects 11-player minimum
  }

  let reserveSlots: number;
  if (isLotBidding) {
    reserveSlots = Math.max(0, protectedTarget - (purchasedCount + 1));
  } else {
    reserveSlots = Math.max(0, protectedTarget - purchasedCount);
  }

  // 4-5. Players still in the auction (bought players and the prospective player excluded)
  // and the price each will next be offered at.
  const market = await availablePlayersWithPrices(client, roomId, mode, prospectivePlayerId ? [prospectivePlayerId] : []);
  const eligibleStartingPrices: number[] = market.map((p) => p.price);

  // Sort prices ascending to pick the cheapest distinct eligible players
  eligibleStartingPrices.sort((a, b) => a - b);

  let requiredReserve = 0;
  let insufficientPlayers = false;
  let warning: string | null = null;

  if (reserveSlots === 0) {
    requiredReserve = 0;
  } else {
    if (eligibleStartingPrices.length < reserveSlots) {
      insufficientPlayers = true;
      requiredReserve = eligibleStartingPrices.reduce((sum, p) => sum + p, 0);
      if (mode === 'FINANCIAL_STRATEGY') {
        warning = 'Warning: Current player inventory is insufficient to guarantee completion of the 15-player squad.';
      } else {
        warning = 'Warning: Current player inventory is insufficient to guarantee completion of the 11-player minimum squad.';
      }
    } else {
      requiredReserve = eligibleStartingPrices.slice(0, reserveSlots).reduce((sum, p) => sum + p, 0);
    }
  }

  // Money for missing positions: after this purchase the team must still be able to buy the
  // cheapest players left in the auction who complete a legal eleven (and, with them, reach
  // the protected squad size). It replaces the count-only reserve when it is larger.
  let reservedForPositions: PlayerPosition[] = [];
  let squadAfter: Array<{ id: string; primaryPosition: PlayerPosition; secondaryPosition: PlayerPosition | null }> =
    team.squad.map((s: any) => s.player);
  if (isLotBidding && prospectivePlayerId) {
    const prospective = await client.player.findUnique({
      where: { id: prospectivePlayerId },
      select: { id: true, primaryPosition: true, secondaryPosition: true },
    });
    if (prospective) squadAfter = [...squadAfter, prospective];
  }
  const completion = cheapestCompletion(squadAfter, market, reserveSlots);
  if (completion && completion.cost > requiredReserve) {
    requiredReserve = completion.cost;
    reservedForPositions = completion.missing;
  }

  requiredReserve = Number(requiredReserve.toFixed(2));
  const maxAffordableBid = Math.max(0, Number((remainingPurse - requiredReserve).toFixed(2)));
  const spendableBudget = maxAffordableBid;

  // For Rush Auction: compute 15-player target advisory warning
  if (mode === 'RUSH') {
    const rush15Slots = isLotBidding
      ? Math.max(0, squadTarget - (purchasedCount + 1))
      : Math.max(0, squadTarget - purchasedCount);

    if (rush15Slots > 0) {
      const rush15Reserve = eligibleStartingPrices.slice(0, rush15Slots).reduce((sum, p) => sum + p, 0);
      if (remainingPurse - rush15Reserve < 0) {
        warning = 'Advisory: Your current purse may make reaching the 15-player squad target financially difficult.';
      }
    }
  }

  return {
    remainingPurse,
    purchasedCount,
    squadTarget,
    remainingSlots,
    reserveSlots,
    requiredReserve,
    spendableBudget,
    maxAffordableBid,
    warning,
    insufficientPlayers,
    reservedForPositions,
  };
}

/**
 * Calculates purse feasibility and squad capacity requirements.
 * Ensures a team cannot bid so much that they cannot complete their minimum squad.
 */
export function checkPurseAndSquadFeasibility(
  teamPurse: number,
  bidAmount: number,
  currentSquadCount: number,
  currentSquadPositions: PlayerPosition[],
  playerPrimaryPosition: PlayerPosition,
  minSquadSize: number,
  maxSquadSize: number,
  minCostPerSlot: number = 0.5
): { valid: boolean; reason?: string } {
  // 1. Max squad size check
  if (currentSquadCount >= maxSquadSize) {
    return {
      valid: false,
      reason: `Squad capacity reached. Maximum allowed is ${maxSquadSize} players.`,
    };
  }

  // 2. Simple affordability
  if (teamPurse < bidAmount) {
    return {
      valid: false,
      reason: `Insufficient funds. Team purse is $${teamPurse.toFixed(2)}M, but bid is $${bidAmount.toFixed(2)}M.`,
    };
  }

  // 3. Positional limits (the goalkeeper limit every room uses)
  const currentGKs = currentSquadPositions.filter((p) => p === PlayerPosition.GK).length;
  if (playerPrimaryPosition === PlayerPosition.GK && currentGKs >= MAX_GOALKEEPERS_PER_TEAM) {
    return {
      valid: false,
      reason: `Positional limit reached: A team can have at most ${MAX_GOALKEEPERS_PER_TEAM} Goalkeepers.`,
    };
  }

  // 4. Positional requirement feasibility
  // If team has 0 GKs, must have at least 1 slot remaining to acquire a GK
  const remainingSlotsAfterPurchase = maxSquadSize - (currentSquadCount + 1);
  const willHaveGK = currentGKs > 0 || playerPrimaryPosition === PlayerPosition.GK;
  if (!willHaveGK && remainingSlotsAfterPurchase < 1) {
    return {
      valid: false,
      reason: 'Squad balance violation: You must retain at least one slot to acquire a mandatory Goalkeeper.',
    };
  }

  // 5. Purse reservation calculation
  // After buying this player, team needs (minSquadSize - (currentSquadCount + 1)) more players
  const slotsNeeded = Math.max(0, minSquadSize - (currentSquadCount + 1));
  const reservedPurse = slotsNeeded * minCostPerSlot;
  const remainingPurseAfterBid = teamPurse - bidAmount;

  if (remainingPurseAfterBid < reservedPurse) {
    return {
      valid: false,
      reason: `Insufficient purse reserve: A bid of $${bidAmount.toFixed(2)}M leaves $${remainingPurseAfterBid.toFixed(2)}M, but you need at least $${reservedPurse.toFixed(2)}M reserved ($${minCostPerSlot.toFixed(2)}M x ${slotsNeeded} slots) to complete your minimum squad of ${minSquadSize}.`,
    };
  }

  return { valid: true };
}

/**
 * Places a bid with atomic concurrency safety and server-authoritative validations.
 */
export async function placeBid(input: PlaceBidInput): Promise<PlaceBidResult> {
  const { roomId, lotId, teamId, userId, amount } = input;

  if (amount <= 0 || isNaN(amount)) {
    throw new BiddingValidationError('Bid amount must be a positive number.');
  }

  // Execute in Prisma transaction with optimistic locking
  const result = await prisma.$transaction(async (tx) => {
    // 0. Row lock on AuctionLot to serialize concurrent bid placement on this lot (a dry run
    // writes nothing, so it holds up no real bid)
    if (!input.dryRun) await tx.$queryRaw`SELECT "id" FROM "AuctionLot" WHERE "id" = ${lotId} FOR UPDATE`;

    // 1. Fetch Room and RoomSettings
    const room = await tx.room.findUnique({
      where: { id: roomId },
      include: { settings: true },
    });

    if (!room) {
      throw new BiddingValidationError('Auction room not found.');
    }

    if (room.status !== RoomStatus.AUCTION_ACTIVE) {
      throw new BiddingValidationError(`Room is not currently in active auction status (${room.status}).`);
    }

    const settings = room.settings;
    if (!settings) {
      throw new BiddingValidationError('Room settings not found.');
    }

    // 2. Fetch Auction
    const auction = await tx.auction.findUnique({
      where: { roomId },
    });

    if (!auction) {
      throw new BiddingValidationError('Auction record not found.');
    }

    if (auction.isPaused || auction.status === AuctionStatus.AUCTION_PAUSED) {
      throw new BiddingValidationError('Auction is currently paused.');
    }

    if (auction.status !== AuctionStatus.LOT_ACTIVE) {
      throw new BiddingValidationError('Auction is not currently accepting bids.');
    }

    // 3. Fetch Lot
    const lot = await tx.auctionLot.findUnique({
      where: { id: lotId },
      include: {
        player: true,
        bids: {
          orderBy: { timestamp: 'desc' },
          take: 5,
        },
        currentWinningTeam: true,
      },
    });

    if (!lot) {
      throw new BiddingValidationError('Auction lot not found.');
    }

    if (lot.roomId !== roomId) {
      throw new BiddingValidationError('Lot does not belong to this auction room.');
    }

    if (lot.status !== LotStatus.IN_AUCTION) {
      throw new BiddingValidationError(`Lot is not currently active for bidding (Status: ${lot.status}).`);
    }

    // 4. Timer check (server-authoritative)
    const now = new Date();
    // The first lot waits for the room's managers to arrive: nobody bids before it opens. (A dry
    // run asks whether a bid would be possible on the lot at all, so it is not held back.)
    const opening = input.dryRun ? null : lotOpening(roomId, lot.id, now.getTime());
    if (opening) {
      throw new BiddingValidationError(
        opening.startsAt
          ? `Bidding opens in ${Math.max(1, Math.ceil((Date.parse(opening.startsAt) - now.getTime()) / 1000))}s.`
          : 'Bidding opens once every manager has arrived.'
      );
    }
    if (lot.timerEndsAt) {
      const deadlineWithGrace = new Date(lot.timerEndsAt.getTime() + 500); // 500ms grace for network latency
      if (now > deadlineWithGrace) {
        throw new BiddingValidationError('Bidding for this lot has expired.');
      }
    }

    // 5. Team & User Membership
    const teamMember = await tx.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId },
      },
      include: {
        team: {
          include: {
            squad: {
              include: { player: true },
            },
          },
        },
        user: true,
      },
    });

    if (!teamMember) {
      throw new BiddingValidationError('You are not a registered member of this team.');
    }

    const team = teamMember.team;
    if (team.roomId !== roomId) {
      throw new BiddingValidationError('Team does not belong to this room.');
    }

    // 6. Check if team already holds highest bid
    if (lot.currentWinningTeamId === teamId && lot.bids.length > 0) {
      throw new BiddingValidationError('Your team already holds the highest bid on this player.');
    }

    // 7. Check if team already owns this player
    const alreadyOwned = team.squad.some((s) => s.playerId === lot.playerId);
    if (alreadyOwned) {
      throw new BiddingValidationError('Your team already owns this player in its squad.');
    }

    // 8. Bid increment check (dynamic for RUSH / FINANCIAL_STRATEGY, static for legacy)
    const minIncrement = getDynamicBidIncrement(lot.currentPrice, settings.auctionMode, settings.bidIncrement);
    let minimumRequiredBid = lot.basePrice;

    if (lot.bids.length > 0) {
      // Must be at least currentPrice + minIncrement
      minimumRequiredBid = Number((lot.currentPrice + minIncrement).toFixed(2));
      if (amount < minimumRequiredBid) {
        if (amount <= lot.basePrice) {
          throw new BiddingValidationError(
            `An opening bid has already been placed on this player. The +0M opening bid option is no longer available. Minimum next bid is $${minimumRequiredBid.toFixed(2)}M.`
          );
        }
        throw new BiddingValidationError(
          `Bid of $${amount}M is too low. Minimum next bid is $${minimumRequiredBid.toFixed(2)}M (current $${lot.currentPrice}M + increment $${minIncrement}M).`
        );
      }
    } else {
      // First bid must be at least basePrice
      if (amount < lot.basePrice) {
        throw new BiddingValidationError(
          `Opening bid of $${amount}M is below player base price ($${lot.basePrice}M).`
        );
      }
    }

    // 9. Purse Feasibility & Squad Capacity
    if (settings.auctionMode) {
      // Mode-specific validation (RUSH / FINANCIAL_STRATEGY): no positional restrictions
      if (team.squad.length >= settings.maxPlayers) {
        throw new BiddingValidationError(
          `Squad capacity reached. Maximum allowed is ${settings.maxPlayers} players.`
        );
      }

      if (team.purse < amount) {
        throw new BiddingValidationError(
          `Insufficient funds. Team purse is $${team.purse.toFixed(2)}M, but bid is $${amount.toFixed(2)}M.`
        );
      }

      const affordability = await calculateMaximumAffordableBid(
        tx,
        roomId,
        teamId,
        lot.playerId,
        true // active lot bidding (Option A)
      );

      if (amount > affordability.maxAffordableBid) {
        const forPositions = affordability.reservedForPositions.length
          ? ` That includes money for ${describePositions(affordability.reservedForPositions)}, which you still need for a legal eleven.`
          : '';
        throw new BiddingValidationError(
          `Bid rejected! Your maximum affordable bid is $${affordability.maxAffordableBid.toFixed(2)}M. You must retain sufficient funds for your remaining squad slots.${forPositions}`
        );
      }
    } else {
      // Legacy room validation: preserves historical positional rules and static reserve
      const squadPositions = team.squad.map((s) => s.player.primaryPosition);
      const minCostPerSlot = Math.min(0.5, settings.bidIncrement);
      const feasibility = checkPurseAndSquadFeasibility(
        team.purse,
        amount,
        team.squad.length,
        squadPositions,
        lot.player.primaryPosition,
        settings.minPlayers,
        settings.squadSize,
        minCostPerSlot
      );

      if (!feasibility.valid) {
        throw new BiddingValidationError(feasibility.reason!);
      }
    }

    // 9b. Squad positions (all rooms): every team must still be able to field a legal
    // eleven after this purchase (goalkeeper limit, last places kept for missing
    // positions, no taking another team's last chance at a core position).
    const positionState = await loadRoomPositionState(tx, roomId);
    const positionViolation = positionRuleViolation({
      player: {
        id: lot.player.id,
        name: lot.player.name,
        primaryPosition: lot.player.primaryPosition,
        secondaryPosition: lot.player.secondaryPosition,
      },
      teamId,
      squads: positionState.squads,
      available: positionState.available,
      maxSlots: settings.auctionMode ? settings.maxPlayers : settings.squadSize,
    });
    if (positionViolation) {
      throw new BiddingValidationError(positionViolation);
    }

    // 9c. Legacy rooms reserve only a flat amount per empty place, which knows nothing about
    // positions: also keep the money for the cheapest players who complete a legal eleven.
    // (Auction-mode rooms include this in the maximum affordable bid above.) Only a bid that
    // takes this away is refused, not one by a team that could not afford it anyway.
    if (!settings.auctionMode) {
      const lotPlayer = {
        id: lot.player.id,
        primaryPosition: lot.player.primaryPosition,
        secondaryPosition: lot.player.secondaryPosition,
      };
      const market = await availablePlayersWithPrices(tx, roomId, null, [lot.playerId]);
      const mine = team.squad.map((s) => s.player);
      const before = cheapestCompletion(mine, [...market, { ...lotPlayer, price: lot.basePrice }]);
      const after = cheapestCompletion([...mine, lotPlayer], market);
      if (before && after && team.purse >= before.cost && team.purse - amount < after.cost) {
        throw new BiddingValidationError(
          `Bid rejected! You must keep $${after.cost.toFixed(2)}M to buy ${describePositions(after.missing)} (the cheapest still in this auction) so your squad can field a legal eleven. Your highest possible bid on ${lot.player.name} is $${Math.max(0, team.purse - after.cost).toFixed(2)}M.`
        );
      }
    }

    // A dry run stops here: the bid would be accepted, and nothing is written.
    if (input.dryRun) return { success: true };

    // 10. Anti-Sniping Check
    let extended = false;
    let newDeadline = lot.timerEndsAt || new Date(now.getTime() + settings.baseCountdownSeconds * 1000);
    const remainingSeconds = (newDeadline.getTime() - now.getTime()) / 1000;

    if (remainingSeconds <= settings.antiSnipingSeconds) {
      extended = true;
      newDeadline = new Date(now.getTime() + settings.antiSnipingExtensionSeconds * 1000);
    }

    // 11. Optimistic Concurrency Update
    // Matches on lotId, status IN_AUCTION, exact version, and exact currentPrice to prevent stale overwrite races
    const updateCount = await tx.auctionLot.updateMany({
      where: {
        id: lot.id,
        status: LotStatus.IN_AUCTION,
        version: lot.version,
        currentPrice: lot.currentPrice,
      },
      data: {
        currentPrice: amount,
        currentWinningTeamId: teamId,
        timerEndsAt: newDeadline,
        version: { increment: 1 },
      },
    });

    if (updateCount.count === 0) {
      throw new ConcurrencyError(
        'A competing bid was placed at the same moment. Please review the updated bid and try again.'
      );
    }

    // 12. Create Bid Record
    const newBid = await tx.bid.create({
      data: {
        lotId: lot.id,
        teamId,
        userId,
        amount,
        timestamp: now,
      },
      include: {
        team: true,
        user: true,
      },
    });

    // 13. Update Auction Record
    await tx.auction.update({
      where: { roomId },
      data: {
        currentHighestBid: amount,
        currentHighestTeamId: teamId,
        currentHighestBidderId: userId,
        timerEndsAt: newDeadline,
        version: { increment: 1 },
      },
    });

    // 14. Record Audit Event: BID_ACCEPTED
    await tx.auctionEvent.create({
      data: {
        roomId,
        auctionId: auction.id,
        type: 'BID_ACCEPTED',
        playerId: lot.playerId,
        teamId,
        userId,
        amount,
        details: {
          lotId: lot.id,
          teamName: team.name,
          username: teamMember.user.username,
          previousPrice: lot.currentPrice,
          newPrice: amount,
        },
        timestamp: now,
      },
    });

    // 15. If extended, record COUNTDOWN_EXTENDED
    if (extended) {
      await tx.auctionEvent.create({
        data: {
          roomId,
          auctionId: auction.id,
          type: 'COUNTDOWN_EXTENDED',
          playerId: lot.playerId,
          teamId,
          userId,
          amount,
          details: {
            extendedBySeconds: settings.antiSnipingExtensionSeconds,
            newDeadline: newDeadline.toISOString(),
          },
          timestamp: now,
        },
      });
    }

    return {
      success: true,
      bid: {
        id: newBid.id,
        lotId: lot.id,
        teamId,
        teamName: team.name,
        userId,
        username: teamMember.user.username,
        amount,
        timestamp: now.toISOString(),
      },
      currentPrice: amount,
      currentWinningTeamId: teamId,
      currentWinningTeamName: team.name,
      timerEndsAt: newDeadline.toISOString(),
      extended,
    };
  });

  return result;
}

/**
 * True when the live lot's highest bid is still `leader`'s (null: nobody has bid), its countdown
 * is still running, and no other team in the room could place the next bid: with a bid nobody
 * can outbid it, without one nobody can afford the opening bid. Each team is refused by the same
 * checks as a real bid (purse, the money kept for the rest of its squad, squad size, positions).
 * Nothing is written. The richest teams are tried first, and the first one that could bid ends
 * the check.
 */
export async function nobodyElseCanBid(roomId: string, lotId: string, leader: string | null) {
  const lot = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    select: { status: true, basePrice: true, currentPrice: true, currentWinningTeamId: true, timerEndsAt: true },
  });
  // Closed, or a new bid leads now (it is checked again once placed).
  if (lot?.status !== LotStatus.IN_AUCTION || lot.currentWinningTeamId !== leader) return false;
  // His countdown ran out: every bid is refused for that alone, and the timer closes him.
  if (lot.timerEndsAt && lot.timerEndsAt <= new Date()) return false;
  const settings = await prisma.roomSettings.findUnique({
    where: { roomId },
    select: { auctionMode: true, bidIncrement: true },
  });
  if (!settings) return false;
  // The lowest bid that would be accepted next, as placeBid works it out.
  const increment = getDynamicBidIncrement(lot.currentPrice, settings.auctionMode, settings.bidIncrement);
  const next = leader ? Number((lot.currentPrice + increment).toFixed(2)) : lot.basePrice;
  const others = await prisma.team.findMany({
    where: leader ? { roomId, id: { not: leader } } : { roomId },
    select: { id: true, purse: true, members: { select: { userId: true }, take: 1 } },
    orderBy: { purse: 'desc' },
  });
  for (const other of others) {
    // No member to bid for it, or less money than the bid (placeBid refuses that too).
    if (!other.members.length || other.purse < next) continue;
    try {
      await placeBid({ roomId, lotId, teamId: other.id, userId: other.members[0].userId, amount: next, dryRun: true });
      return false; // this team could bid
    } catch (err) {
      if (!(err instanceof BiddingValidationError)) throw err;
    }
  }
  return true;
}
