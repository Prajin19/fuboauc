import { prisma } from '@/lib/prisma';
import { Prisma, TradingWindowStatus, LineupStatus, PlayerPosition, TradeStatus } from '@prisma/client';
import { checkAndExpireTradingWindow } from './trading-window.service';

export class TradeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TradeValidationError';
  }
}

/**
 * A trade that both teams accepted can no longer go through as proposed (a player changed
 * hands, or the squads changed so the swap now breaks squad rules). Retrying cannot help,
 * so the accept flow expires the offer when it sees this error.
 */
export class TradeExecutionAbortedError extends TradeValidationError {
  /** Set by acceptTradeOffer once it has expired the offer. */
  expiredOffer?: unknown;

  constructor(message: string) {
    super(message);
    this.name = 'TradeExecutionAbortedError';
  }
}

export class TradeAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TradeAuthorizationError';
  }
}

/**
 * Validates team authorization for trade proposals and actions.
 * Checks whether user is captain or authorized team member.
 */
export async function validateTeamAuthorization(userId: string, teamId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      members: true,
      room: { include: { settings: true } },
    },
  });

  if (!team) {
    throw new TradeValidationError('Team not found');
  }

  const isCaptain = team.captainId === userId;
  const isMember = team.members.some((m) => m.userId === userId);

  if (!isCaptain && !isMember) {
    throw new TradeAuthorizationError('You are not a member of this team');
  }

  return { team, isCaptain };
}

/**
 * Validates trade proposal creation terms.
 */
export async function validateTradeCreation(
  userId: string,
  roomId: string,
  senderTeamId: string,
  receiverTeamId: string,
  offeredPlayerIds: string[],
  requestedPlayerIds: string[]
) {
  // 1. Teams must be different
  if (senderTeamId === receiverTeamId) {
    throw new TradeValidationError('A team cannot propose a trade with itself');
  }

  // 2. Both teams belong to same room
  const [senderTeam, receiverTeam, room] = await Promise.all([
    prisma.team.findUnique({
      where: { id: senderTeamId },
      include: {
        squad: { include: { player: true } },
        finalLineup: { include: { players: true } },
      },
    }),
    prisma.team.findUnique({
      where: { id: receiverTeamId },
      include: {
        squad: { include: { player: true } },
        finalLineup: { include: { players: true } },
      },
    }),
    prisma.room.findUnique({
      where: { id: roomId },
      include: { settings: true, tradingWindow: true },
    }),
  ]);

  if (!senderTeam || !receiverTeam || !room) {
    throw new TradeValidationError('Invalid team or room specified');
  }

  if (senderTeam.roomId !== roomId || receiverTeam.roomId !== roomId) {
    throw new TradeValidationError('Both teams must belong to the same room');
  }

  // 3. Authorization check
  const isSenderMember = senderTeam.captainId === userId ||
    (await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: senderTeamId, userId } } }));

  if (!isSenderMember) {
    throw new TradeAuthorizationError('Unauthorized: You can only propose trades on behalf of your own team');
  }

  // 4. Trading window must be open
  await assertTradingOpen(roomId);

  // 5. Must have at least 1 player on each side
  if (!offeredPlayerIds || offeredPlayerIds.length === 0) {
    throw new TradeValidationError('At least one player must be offered in the exchange');
  }

  if (!requestedPlayerIds || requestedPlayerIds.length === 0) {
    throw new TradeValidationError('At least one player must be requested in the exchange');
  }

  // 6. Check duplicates within and across sides
  const allIds = [...offeredPlayerIds, ...requestedPlayerIds];
  const uniqueIds = new Set(allIds);
  if (uniqueIds.size !== allIds.length) {
    throw new TradeValidationError('Duplicate players cannot be included in a trade proposal');
  }

  // 7. Verify ownership
  const senderOwnedMap = new Map(senderTeam.squad.map((s) => [s.playerId, s]));
  const receiverOwnedMap = new Map(receiverTeam.squad.map((s) => [s.playerId, s]));

  for (const pId of offeredPlayerIds) {
    if (!senderOwnedMap.has(pId)) {
      throw new TradeValidationError(`Your team does not currently own offered player ${pId}`);
    }
  }

  for (const pId of requestedPlayerIds) {
    if (!receiverOwnedMap.has(pId)) {
      throw new TradeValidationError(`Opponent team does not currently own requested player ${pId}`);
    }
  }

  // 7b. No duplicate offers: the same two teams already have an open offer exchanging
  // exactly these players.
  const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
  const openOffers = await prisma.tradeOffer.findMany({
    where: {
      roomId,
      status: { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] },
      OR: [
        { senderTeamId, receiverTeamId },
        { senderTeamId: receiverTeamId, receiverTeamId: senderTeamId },
      ],
    },
    include: { versions: { include: { players: true } } },
  });
  for (const open of openOffers) {
    const current = open.versions.find((v) => v.versionNumber === open.currentVersionNumber);
    if (!current) continue;
    const fromSender = current.players.filter((p) => p.fromTeamId === senderTeamId).map((p) => p.playerId);
    const fromReceiver = current.players.filter((p) => p.fromTeamId === receiverTeamId).map((p) => p.playerId);
    if (sameSet(fromSender, offeredPlayerIds) && sameSet(fromReceiver, requestedPlayerIds)) {
      throw new TradeValidationError('An identical trade offer between these teams is already open.');
    }
  }

  // 8. Locked lineup checks
  if (senderTeam.finalLineup?.status === LineupStatus.LOCKED) {
    throw new TradeValidationError('Your final lineup is locked for tournament play; trading is not permitted');
  }

  if (receiverTeam.finalLineup?.status === LineupStatus.LOCKED) {
    throw new TradeValidationError('Target team final lineup is locked for tournament play; trading is not permitted');
  }

  // 9-10. Post-trade squad size and goalkeeper rules (shared with execution-time recheck)
  assertSquadRulesAfterTrade({
    senderSquad: senderTeam.squad,
    receiverSquad: receiverTeam.squad,
    senderOutIds: offeredPlayerIds,
    receiverOutIds: requestedPlayerIds,
    minPlayers: room.settings?.minPlayers ?? 11,
    maxPlayers: room.settings?.maxPlayers ?? 18,
  });

  return { senderTeam, receiverTeam, room };
}

/**
 * Every trade action needs trading to be open. An overdue window is closed first and the
 * window is read afterwards, so a request arriving just after the deadline is refused even
 * before the server's timer has closed it.
 */
export async function assertTradingOpen(roomId: string): Promise<void> {
  await checkAndExpireTradingWindow(roomId);
  const window = await prisma.tradingWindow.findUnique({ where: { roomId }, select: { status: true } });
  if (!window || window.status !== TradingWindowStatus.OPEN) {
    throw new TradeValidationError(`Trading window is not currently open (Status: ${window?.status || 'NOT_STARTED'})`);
  }
}

/**
 * Inside a trade write: holds the room's trading window row (FOR SHARE) and checks trading
 * is still open and before its deadline. Closing trading updates that row, so a close and a
 * trade write are ordered: either the write sees trading closed and stops, or the close
 * waits for the write and then expires what it left open. Take it before any other lock.
 */
export async function lockOpenTradingWindow(tx: Prisma.TransactionClient, roomId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ status: string; closesAt: Date | null }>>`
    SELECT "status", "closesAt" FROM "TradingWindow" WHERE "roomId" = ${roomId} FOR SHARE`;
  const window = rows[0];
  if (
    !window ||
    window.status !== TradingWindowStatus.OPEN ||
    (window.closesAt !== null && new Date(window.closesAt).getTime() <= Date.now())
  ) {
    throw new TradeValidationError('Trading window is not currently open');
  }
}

type SquadEntryWithPosition = { playerId: string; player: { primaryPosition: PlayerPosition } };

/**
 * Squad size and goalkeeper rules for a trade, given both squads as they are now.
 * Used when a proposal is created and again, under lock, when it executes (squads can
 * change through other trades in between).
 *
 * - No team may end above maxPlayers.
 * - A team may end below minPlayers only if the trade does not shrink it (a short squad
 *   can still swap 1-for-1 or gain players).
 * - A team that has a goalkeeper must keep at least one; a team without one is not blocked.
 */
export function assertSquadRulesAfterTrade(args: {
  senderSquad: SquadEntryWithPosition[];
  receiverSquad: SquadEntryWithPosition[];
  senderOutIds: string[];
  receiverOutIds: string[];
  minPlayers: number;
  maxPlayers: number;
  labels?: { sender: string; receiver: string };
}): void {
  const { senderSquad, receiverSquad, senderOutIds, receiverOutIds, minPlayers, maxPlayers, labels } = args;
  // Proposal-time wording is addressed to the proposer; execution-time wording names the teams.
  const prefix = labels ? 'Execution aborted: ' : '';
  const fail = (message: string): never => {
    throw labels ? new TradeExecutionAbortedError(message) : new TradeValidationError(message);
  };
  const sides = [
    {
      squad: senderSquad,
      outIds: senderOutIds,
      inIds: receiverOutIds,
      inSquad: receiverSquad,
      limitOwner: labels ? `${labels.sender}'s` : 'your team',
      squadOwner: labels ? `${labels.sender}'s` : 'your',
      team: labels ? labels.sender : 'Your team',
    },
    {
      squad: receiverSquad,
      outIds: receiverOutIds,
      inIds: senderOutIds,
      inSquad: senderSquad,
      limitOwner: labels ? `${labels.receiver}'s` : 'target team',
      squadOwner: labels ? `${labels.receiver}'s` : 'target team',
      team: labels ? labels.receiver : 'Target team',
    },
  ];

  for (const side of sides) {
    const newCount = side.squad.length - side.outIds.length + side.inIds.length;
    if (newCount > maxPlayers) {
      fail(`${prefix}Trade would exceed ${side.limitOwner} squad limit of ${maxPlayers} players`);
    }
    if (newCount < minPlayers && newCount < side.squad.length) {
      fail(
        `${prefix}Trade would reduce ${side.squadOwner} squad below minimum required ${minPlayers} players`
      );
    }

    const isGk = (entry?: SquadEntryWithPosition) => entry?.player.primaryPosition === PlayerPosition.GK;
    const ownMap = new Map(side.squad.map((e) => [e.playerId, e]));
    const otherMap = new Map(side.inSquad.map((e) => [e.playerId, e]));
    const gks = side.squad.filter((e) => isGk(e)).length;
    const gksOut = side.outIds.filter((id) => isGk(ownMap.get(id))).length;
    const gksIn = side.inIds.filter((id) => isGk(otherMap.get(id))).length;
    if (gks > 0 && gks - gksOut + gksIn < 1) {
      fail(`${prefix}${side.team} must retain at least one goalkeeper in the squad`);
    }
  }
}
