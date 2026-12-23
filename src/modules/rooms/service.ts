import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { AuctionEventType, RoomStatus, RoomVisibility, RoomMemberRole, StartingPriceMode } from '@prisma/client';
import { FLAT_STARTING_PRICE } from '../players/rating-pricing';
import { saveRoomResultsQuietly } from '../users/room-results';
import { CreateRoomInput, UpdateRoomSettingsInput, PublicRoomsFilter, RoomDetails } from './types';

// Generate clean 6-character uppercase alphanumeric room code
export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Avoid easily confused 0, O, 1, I
  let code = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

/**
 * Squad rules must be satisfiable: minimum squad <= squad target <= maximum squad.
 * (e.g. a minimum above the target, or a target above the maximum, can never be met.)
 */
export function assertSquadSizeRules(minPlayers: number, squadSize: number, maxPlayers: number): void {
  if (minPlayers > squadSize) {
    throw new Error(`Minimum players (${minPlayers}) cannot exceed the squad target (${squadSize}).`);
  }
  if (squadSize > maxPlayers) {
    throw new Error(`Squad target (${squadSize}) cannot exceed the maximum squad size (${maxPlayers}).`);
  }
}

export async function createRoom(userId: string, input: CreateRoomInput): Promise<{ id: string; code: string }> {
  // Ensure creator exists
  const creator = await prisma.user.findUnique({ where: { id: userId } });
  if (!creator) {
    throw new Error('User not found');
  }

  // Generate unique code with collision retry
  let code = generateRoomCode();
  let attempts = 0;
  while (attempts < 10) {
    const existing = await prisma.room.findUnique({ where: { code } });
    if (!existing) break;
    code = generateRoomCode();
    attempts++;
  }

  const initialPurse = input.initialPurse ?? 100.0;
  const maxTeams = input.maxTeams ?? 8;
  const maxMembersPerTeam = input.maxMembersPerTeam ?? 1;
  assertSquadSizeRules(input.minPlayers ?? 11, input.squadSize ?? 15, input.maxPlayers ?? 18);

  const result = await prisma.$transaction(async (tx) => {
    // 1. Create Room
    const room = await tx.room.create({
      data: {
        code,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        adminId: userId,
        visibility: input.visibility,
        status: RoomStatus.WAITING,
        maxTeams,
      },
    });

    // 2. Create Room Settings
    await tx.roomSettings.create({
      data: {
        roomId: room.id,
        initialPurse,
        squadSize: input.squadSize ?? 15,
        minPlayers: input.minPlayers ?? 11,
        maxPlayers: input.maxPlayers ?? 18,
        maxMembersPerTeam,
        playersPerRound: input.playersPerRound ?? 7,
        baseCountdownSeconds: input.baseCountdownSeconds ?? 30,
        bidIncrement: input.bidIncrement ?? 0.5,
        antiSnipingSeconds: input.antiSnipingSeconds ?? 5,
        antiSnipingExtensionSeconds: input.antiSnipingExtensionSeconds ?? 10,
        allowUnsoldReturn: input.allowUnsoldReturn ?? true,
        tradingDurationMinutes: input.tradingDurationMinutes ?? 15,
        tournamentFormat: input.tournamentFormat ?? 'LEAGUE_PLAYOFF',
        randomSeed: input.randomSeed?.trim() || null,
        auctionMode: input.auctionMode !== undefined ? input.auctionMode : 'RUSH',
        startingPriceMode: input.startingPriceMode ?? StartingPriceMode.CATALOG,
      },
    });

    // 3. Automatically add creator as room ADMIN member
    await tx.roomMembership.create({
      data: {
        roomId: room.id,
        userId,
        role: RoomMemberRole.ADMIN,
      },
    });

    return room;
  });

  return { id: result.id, code: result.code };
}

/**
 * The public rooms directory: only lobbies still waiting for players. A room drops out as soon as
 * it leaves WAITING (registration closed, auction ready or started, trading, tournament, finished),
 * and while every participant place is taken, because joinRoomByCode would turn the visitor away.
 */
export async function getPublicRooms(filter: PublicRoomsFilter = {}) {
  const where: any = {
    visibility: RoomVisibility.PUBLIC,
    status: RoomStatus.WAITING,
    isDemo: false,
  };

  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search, mode: 'insensitive' } },
      { description: { contains: filter.search, mode: 'insensitive' } },
    ];
  }

  const rooms = await prisma.room.findMany({
    where,
    include: {
      admin: { select: { username: true } },
      settings: { select: { maxMembersPerTeam: true } },
      teams: { select: { id: true } },
      members: { select: { id: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  const joinable = rooms.filter((r) => r.members.length < participantCapacity(r.maxTeams, r.settings));

  let mapped = joinable.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    status: r.status,
    visibility: r.visibility,
    maxTeams: r.maxTeams,
    teamCount: r.teams.length,
    memberCount: r.members.length,
    adminUsername: r.admin.username,
    createdAt: r.createdAt,
    availableSlots: Math.max(0, r.maxTeams - r.teams.length),
  }));

  // Open team places only (with more managers per team, a full room can still take a member).
  if (filter.onlyAvailable) {
    mapped = mapped.filter((r) => r.availableSlots > 0);
  }

  return mapped;
}

/** How many people a room takes: every team at its manager limit. */
function participantCapacity(maxTeams: number, settings: { maxMembersPerTeam: number } | null): number {
  return maxTeams * (settings?.maxMembersPerTeam ?? 1);
}

export async function getRoomByCode(code: string, currentUserId?: string): Promise<RoomDetails> {
  const room = await prisma.room.findUnique({
    where: { code: code.toUpperCase().trim() },
    include: {
      admin: { select: { id: true, username: true } },
      settings: true,
      members: {
        include: {
          user: { select: { id: true, username: true, avatarUrl: true } },
        },
      },
      teams: {
        include: {
          captain: { select: { id: true, username: true } },
          members: {
            include: {
              user: { select: { id: true, username: true } },
            },
          },
        },
      },
    },
  });

  if (!room) {
    throw new Error('Room not found');
  }

  // Map memberships with team assignments
  const userTeamMap = new Map<string, { teamId: string; teamName: string }>();
  room.teams.forEach((team) => {
    team.members.forEach((m) => {
      userTeamMap.set(m.userId, { teamId: team.id, teamName: team.name });
    });
  });

  const members = room.members.map((m) => {
    const assignedTeam = userTeamMap.get(m.userId);
    const resolvedUsername = m.user?.username || 'Unknown User';
    const resolvedAvatarUrl = m.user?.avatarUrl || null;
    return {
      id: m.id,
      userId: m.userId,
      username: resolvedUsername,
      avatarUrl: resolvedAvatarUrl,
      role: m.role,
      joinedAt: m.joinedAt,
      teamId: assignedTeam?.teamId || null,
      teamName: assignedTeam?.teamName || null,
      user: m.user
        ? {
            id: m.user.id,
            username: m.user.username,
            avatarUrl: m.user.avatarUrl,
          }
        : null,
    };
  });

  const teams = room.teams.map((t) => ({
    id: t.id,
    name: t.name,
    badge: t.badge,
    purse: t.purse,
    initialPurse: t.initialPurse,
    captainId: t.captainId,
    captainUsername: t.captain?.username || 'Unknown Captain',
    members: t.members.map((tm) => ({
      userId: tm.userId,
      username: tm.user?.username || 'Unknown User',
      role: tm.role,
      joinedAt: tm.joinedAt,
      user: tm.user
        ? {
            id: tm.user.id,
            username: tm.user.username,
            avatarUrl: null,
          }
        : null,
    })),
  }));

  const isCurrentUserAdmin = currentUserId ? room.adminId === currentUserId : false;
  const userMembership = currentUserId
    ? members.find((m) => m.userId === currentUserId) || null
    : null;

  return {
    id: room.id,
    code: room.code,
    name: room.name,
    description: room.description,
    adminId: room.adminId,
    adminUsername: room.admin?.username || 'Unknown Admin',
    visibility: room.visibility,
    status: room.status,
    maxTeams: room.maxTeams,
    createdAt: room.createdAt,
    settings: room.settings
      ? {
          initialPurse: room.settings.initialPurse,
          squadSize: room.settings.squadSize,
          minPlayers: room.settings.minPlayers,
          maxPlayers: room.settings.maxPlayers,
          maxMembersPerTeam: room.settings.maxMembersPerTeam,
          playersPerRound: room.settings.playersPerRound,
          baseCountdownSeconds: room.settings.baseCountdownSeconds,
          bidIncrement: room.settings.bidIncrement,
          antiSnipingSeconds: room.settings.antiSnipingSeconds,
          antiSnipingExtensionSeconds: room.settings.antiSnipingExtensionSeconds,
          allowUnsoldReturn: room.settings.allowUnsoldReturn,
          tradingDurationMinutes: room.settings.tradingDurationMinutes,
          tournamentFormat: room.settings.tournamentFormat,
          randomSeed: room.settings.randomSeed,
          auctionMode: room.settings.auctionMode,
          startingPriceMode: room.settings.startingPriceMode,
        }
      : null,
    members,
    teams,
    isCurrentUserAdmin,
    currentUserMembership: userMembership
      ? {
          role: userMembership.role,
          teamId: userMembership.teamId,
        }
      : null,
  };
}

export async function joinRoomByCode(userId: string, code: string): Promise<{ success: boolean; roomId: string }> {
  const found = await prisma.room.findUnique({
    where: { code: code.toUpperCase().trim() },
    select: { id: true, isDemo: true },
  });

  // A practice auction against AI teams is one person's: nobody joins it.
  if (!found || found.isDemo) {
    throw new Error('Invalid room invitation code');
  }

  // Checked and joined under the room's row lock, as status changes and other joins take it:
  // nobody gets in at the moment the room leaves the lobby, nor past its capacity.
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${found.id} FOR NO KEY UPDATE`;
    const room = await tx.room.findUnique({
      where: { id: found.id },
      include: { members: { select: { userId: true } }, settings: true },
    });
    if (!room) throw new Error('Invalid room invitation code');

    // Already a member: proceed to the room, whatever its phase.
    if (room.members.some((m) => m.userId === userId)) {
      return { success: true, roomId: room.id };
    }

    // Only a lobby still waiting for players takes new people; once registration closes or the
    // auction starts, the room is its members' alone.
    if (room.status !== RoomStatus.WAITING) {
      throw new Error(`Room is not accepting new participants (Current status: ${room.status})`);
    }

    if (room.members.length >= participantCapacity(room.maxTeams, room.settings)) {
      throw new Error('This room has reached maximum participant capacity');
    }

    await tx.roomMembership.create({
      data: {
        roomId: room.id,
        userId,
        role: RoomMemberRole.MEMBER,
      },
    });

    return { success: true, roomId: room.id };
  });
}

export async function updateRoomSettings(
  userId: string,
  roomId: string,
  input: UpdateRoomSettingsInput
): Promise<boolean> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { settings: true },
  });

  if (!room) {
    throw new Error('Room not found');
  }

  if (room.adminId !== userId) {
    throw new Error('Unauthorized: Only room administrator can modify room settings');
  }

  if (room.status !== RoomStatus.WAITING && room.status !== RoomStatus.REGISTRATION_CLOSED) {
    throw new Error('Room settings cannot be changed after auction preparation has finalized');
  }

  await prisma.$transaction(async (tx) => {
    // Serialize with pool generation and status changes, then re-check under the lock.
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;
    const locked = await tx.room.findUnique({ where: { id: roomId }, include: { settings: true } });
    if (!locked || !locked.settings) throw new Error('Room not found');
    if (locked.status !== RoomStatus.WAITING && locked.status !== RoomStatus.REGISTRATION_CLOSED) {
      throw new Error('Room settings cannot be changed after auction preparation has finalized');
    }
    const current = locked.settings;

    // The effective squad rules after this update must be satisfiable.
    assertSquadSizeRules(
      input.minPlayers ?? current.minPlayers,
      input.squadSize ?? current.squadSize,
      input.maxPlayers ?? current.maxPlayers
    );

    const nextPurse = input.initialPurse ?? current.initialPurse;
    const nextSquadSize = input.squadSize ?? current.squadSize;
    const nextMode = input.auctionMode !== undefined ? input.auctionMode : current.auctionMode;
    const purseChanged = nextPurse !== current.initialPurse;
    const nextPriceMode = input.startingPriceMode ?? current.startingPriceMode;
    const priceModeChanged = nextPriceMode !== current.startingPriceMode;
    // Pool prices come from the catalog or the flat starting price, so only the starting-price
    // setting reprices the pool; once the pool is locked none of these can change.
    const poolSettingsChanged =
      purseChanged || nextSquadSize !== current.squadSize || nextMode !== current.auctionMode || priceModeChanged;

    if (poolSettingsChanged && current.isPoolLocked && (await tx.roomAuctionPlayer.count({ where: { roomId } })) > 0) {
      throw new Error(
        'The player pool is locked, so the purse, squad target, auction mode and starting prices can no longer be edited.'
      );
    }

    if (priceModeChanged) {
      // Lots copy their opening price from the pool when the auction is prepared, so the pool
      // can only be repriced before that.
      if ((await tx.auctionLot.count({ where: { roomId } })) > 0) {
        throw new Error('Starting prices cannot change after the auction has been prepared.');
      }
      if (nextPriceMode === StartingPriceMode.FLAT) {
        await tx.roomAuctionPlayer.updateMany({ where: { roomId }, data: { basePriceSnapshot: FLAT_STARTING_PRICE } });
      } else {
        await tx.$executeRaw`
          UPDATE "RoomAuctionPlayer" AS rap SET "basePriceSnapshot" = p."basePrice"
          FROM "Player" AS p WHERE rap."playerId" = p."id" AND rap."roomId" = ${roomId}`;
      }
    }

    if (purseChanged) {
      // Pre-auction only (checked above), so no team has spent anything yet: every
      // existing team starts with the new purse, like teams created after this change.
      const purchases = await tx.playerPurchase.count({ where: { roomId } });
      if (purchases > 0) {
        throw new Error('The starting purse cannot change after players have been purchased.');
      }
      await tx.team.updateMany({
        where: { roomId },
        data: { purse: nextPurse, initialPurse: nextPurse },
      });
    }

    if (input.name || input.description !== undefined || input.maxTeams) {
      await tx.room.update({
        where: { id: roomId },
        data: {
          ...(input.name ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description.trim() || null } : {}),
          ...(input.maxTeams ? { maxTeams: input.maxTeams } : {}),
        },
      });
    }

    await tx.roomSettings.update({
      where: { roomId },
      data: {
        ...(input.initialPurse !== undefined ? { initialPurse: input.initialPurse } : {}),
        ...(input.squadSize !== undefined ? { squadSize: input.squadSize } : {}),
        ...(input.minPlayers !== undefined ? { minPlayers: input.minPlayers } : {}),
        ...(input.maxPlayers !== undefined ? { maxPlayers: input.maxPlayers } : {}),
        ...(input.maxMembersPerTeam !== undefined ? { maxMembersPerTeam: input.maxMembersPerTeam } : {}),
        ...(input.playersPerRound !== undefined ? { playersPerRound: input.playersPerRound } : {}),
        ...(input.baseCountdownSeconds !== undefined ? { baseCountdownSeconds: input.baseCountdownSeconds } : {}),
        ...(input.bidIncrement !== undefined ? { bidIncrement: input.bidIncrement } : {}),
        ...(input.antiSnipingSeconds !== undefined ? { antiSnipingSeconds: input.antiSnipingSeconds } : {}),
        ...(input.antiSnipingExtensionSeconds !== undefined ? { antiSnipingExtensionSeconds: input.antiSnipingExtensionSeconds } : {}),
        ...(input.allowUnsoldReturn !== undefined ? { allowUnsoldReturn: input.allowUnsoldReturn } : {}),
        ...(input.tradingDurationMinutes !== undefined ? { tradingDurationMinutes: input.tradingDurationMinutes } : {}),
        ...(input.tournamentFormat !== undefined ? { tournamentFormat: input.tournamentFormat } : {}),
        ...(input.auctionMode !== undefined ? { auctionMode: input.auctionMode } : {}),
        ...(input.startingPriceMode !== undefined ? { startingPriceMode: input.startingPriceMode } : {}),
      },
    });
  });

  return true;
}

export async function updateRoomStatus(
  userId: string,
  roomId: string,
  newStatus: RoomStatus
): Promise<RoomStatus> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: true },
  });

  if (!room) {
    throw new Error('Room not found');
  }

  if (room.adminId !== userId) {
    throw new Error('Unauthorized: Only room administrator can modify room status');
  }

  const currentStatus = room.status;

  // Validate allowed state transitions for Phase 2:
  // WAITING -> REGISTRATION_CLOSED
  // REGISTRATION_CLOSED -> WAITING
  // REGISTRATION_CLOSED -> AUCTION_READY (requires at least 2 teams)
  // AUCTION_READY -> REGISTRATION_CLOSED

  // Transitions that must go through their own workflow action (which creates/validates the
  // auction or tournament state) are not available as a plain status change.
  const workflowOnly: Partial<Record<RoomStatus, Partial<Record<RoomStatus, string>>>> = {
    [RoomStatus.AUCTION_READY]: {
      [RoomStatus.AUCTION_ACTIVE]: 'The auction starts on its own when every franchise is ready or the countdown ends.',
    },
    [RoomStatus.AUCTION_ACTIVE]: { [RoomStatus.TRADING]: 'Trading starts automatically when the auction ends.' },
    [RoomStatus.TRADING]: {
      [RoomStatus.TOURNAMENT]: 'The tournament starts automatically when squad submission ends.',
      [RoomStatus.COMPLETED]: 'The room finishes on its own after the tournament.',
    },
    [RoomStatus.TOURNAMENT]: { [RoomStatus.COMPLETED]: 'The room finishes on its own after the tournament.' },
  };
  const workflowHint = workflowOnly[currentStatus]?.[newStatus];
  if (workflowHint) {
    throw new Error(`Cannot change the room from ${currentStatus} to ${newStatus} directly. ${workflowHint}`);
  }

  const allowedTransitions: Record<RoomStatus, RoomStatus[]> = {
    [RoomStatus.WAITING]: [RoomStatus.REGISTRATION_CLOSED],
    [RoomStatus.REGISTRATION_CLOSED]: [RoomStatus.WAITING, RoomStatus.AUCTION_READY],
    [RoomStatus.AUCTION_READY]: [RoomStatus.REGISTRATION_CLOSED],
    [RoomStatus.AUCTION_ACTIVE]: [],
    [RoomStatus.TRADING]: [],
    [RoomStatus.TOURNAMENT]: [],
    [RoomStatus.COMPLETED]: [],
  };

  const validNextStates = allowedTransitions[currentStatus] || [];
  if (!validNextStates.includes(newStatus)) {
    throw new Error(`Invalid state transition from ${currentStatus} to ${newStatus}`);
  }

  // Pre-condition check when moving to AUCTION_READY: must have at least 2 teams
  if (newStatus === RoomStatus.AUCTION_READY) {
    if (room.teams.length < 2) {
      throw new Error('Cannot prepare auction: At least 2 teams must be formed');
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.room.update({
      where: { id: roomId },
      data: { status: newStatus },
    });
    // Marking the auction ready starts its countdown (AUCTION_START_SECONDS in room-phase.service).
    if (newStatus === RoomStatus.AUCTION_READY) {
      await tx.auctionEvent.create({
        data: { roomId, type: AuctionEventType.AUCTION_INITIALIZED, userId, details: { markedReady: true } },
      });
    }
    return changed;
  });

  return updated.status;
}

/** Why a room was marked ready for the auction without its admin. */
export type AutomaticReadyReason = 'ROOM_FULL' | 'ALL_TEAMS_READY';

/**
 * Marks the room ready for the auction without its admin, as Mark Auction Ready does (which
 * starts the start countdown). ROOM_FULL: every franchise slot is filled while registration is
 * open, and only the first time (once the room has been marked ready, going back is the
 * admin's call). ALL_TEAMS_READY: every franchise voted ready during registration. Needs at
 * least two teams. Returns whether the room was marked.
 */
export async function markAuctionReadyAutomatically(roomId: string, reason: AutomaticReadyReason): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // The room's row lock, as the auction start takes: two of these never both fire.
    await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR UPDATE`;
    const room = await tx.room.findUnique({
      where: { id: roomId },
      select: { status: true, maxTeams: true, _count: { select: { teams: true } } },
    });
    if (!room || room._count.teams < 2) return false;
    if (reason === 'ROOM_FULL') {
      if (room.status !== RoomStatus.WAITING || room._count.teams < room.maxTeams) return false;
      const markedBefore = await tx.auctionEvent.count({ where: { roomId, type: AuctionEventType.AUCTION_INITIALIZED } });
      if (markedBefore > 0) return false;
    } else if (room.status !== RoomStatus.WAITING && room.status !== RoomStatus.REGISTRATION_CLOSED) {
      return false;
    }
    await tx.room.update({ where: { id: roomId }, data: { status: RoomStatus.AUCTION_READY } });
    // The start countdown runs from this event (room-phase.service), as when the admin marks it.
    await tx.auctionEvent.create({
      data: { roomId, type: AuctionEventType.AUCTION_INITIALIZED, details: { markedReady: true, automatic: reason } },
    });
    return true;
  });
}

export async function regenerateInvitationCode(userId: string, roomId: string): Promise<string> {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new Error('Room not found');
  if (room.adminId !== userId) {
    throw new Error('Unauthorized: Only room administrator can regenerate the invitation code');
  }

  let newCode = generateRoomCode();
  let attempts = 0;
  while (attempts < 10) {
    const existing = await prisma.room.findUnique({ where: { code: newCode } });
    if (!existing) break;
    newCode = generateRoomCode();
    attempts++;
  }

  await prisma.room.update({
    where: { id: roomId },
    data: { code: newCode },
  });

  return newCode;
}

export async function removeRoomMember(userId: string, roomId: string, targetUserId: string): Promise<boolean> {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new Error('Room not found');
  if (room.adminId !== userId) {
    throw new Error('Unauthorized: Only room administrator can remove participants');
  }

  if (targetUserId === room.adminId) {
    throw new Error('Cannot remove room administrator');
  }

  if (room.status !== RoomStatus.WAITING && room.status !== RoomStatus.REGISTRATION_CLOSED) {
    throw new Error('Cannot remove participants once auction preparation is finalized');
  }

  await prisma.$transaction(async (tx) => {
    // If user is in a team, remove team membership
    const teamMember = await tx.teamMember.findFirst({
      where: {
        userId: targetUserId,
        team: { roomId },
      },
      include: { team: { include: { members: true } } },
    });

    if (teamMember) {
      if (teamMember.team.members.length === 1) {
        // Sole member, delete team
        await tx.team.delete({ where: { id: teamMember.teamId } });
      } else {
        // If captain, transfer captaincy to another member
        if (teamMember.role === 'CAPTAIN') {
          const nextCaptain = teamMember.team.members.find((m) => m.userId !== targetUserId);
          if (nextCaptain) {
            await tx.team.update({
              where: { id: teamMember.teamId },
              data: { captainId: nextCaptain.userId },
            });
            await tx.teamMember.update({
              where: { id: nextCaptain.id },
              data: { role: 'CAPTAIN' },
            });
          }
        }
        await tx.teamMember.delete({ where: { id: teamMember.id } });
      }
    }

    // Remove room membership
    await tx.roomMembership.deleteMany({
      where: { roomId, userId: targetUserId },
    });
  });

  return true;
}

/**
 * Closes a room for good: deletes the room and everything in it (settings, members, teams,
 * squads, auction, bids, trades, lineups, tournament, chat). Users and the player catalog
 * are not touched. Room administrator only. Every room table cascades from Room in the
 * database, so the single delete removes it all at once or nothing at all. A finished room's
 * results are saved first (UserRoomResult), so its members keep them.
 */
export async function deleteRoom(userId: string, roomCode: string): Promise<{ id: string; code: string }> {
  const room = await prisma.room.findUnique({
    where: { code: roomCode.toUpperCase() },
    select: { id: true, code: true, adminId: true, status: true },
  });
  if (!room) throw new Error('Room not found');
  if (room.adminId !== userId) {
    throw new Error('Unauthorized: Only the room administrator can close the room');
  }
  if (room.status === RoomStatus.COMPLETED) await saveRoomResultsQuietly(room.id);

  for (let attempt = 1; ; attempt++) {
    try {
      const deleted = await prisma.room.deleteMany({ where: { id: room.id, adminId: userId } });
      if (deleted.count === 0) throw new Error('Room not found');
      return { id: room.id, code: room.code };
    } catch (err: any) {
      // A bid or lot change landing at the same moment can deadlock with the delete
      // (Postgres aborts one side). Give that transaction a moment to finish, then retry.
      const deadlock = err?.code === 'P2034' || /deadlock/i.test(String(err?.message ?? ''));
      if (!deadlock || attempt >= 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
}
