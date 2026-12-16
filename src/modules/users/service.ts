import { prisma } from '@/lib/prisma';
import { AuthUser } from '../auth/types';

export interface UserDashboardData {
  user: AuthUser;
  availableRooms: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    status: string;
    visibility: string;
    maxTeams: number;
    teamCount: number;
    adminUsername: string;
    createdAt: Date;
  }>;
  joinedRooms: Array<{
    id: string;
    code: string;
    name: string;
    status: string;
    visibility: string;
    role: string;
    joinedAt: Date;
    teamName: string | null;
  }>;
  createdRooms: Array<{
    id: string;
    code: string;
    name: string;
    status: string;
    visibility: string;
    teamCount: number;
    createdAt: Date;
  }>;
  teamMemberships: Array<{
    teamId: string;
    teamName: string;
    role: string;
    roomName: string;
    roomCode: string;
    roomId: string;
    purse: number;
    playerCount: number;
  }>;
  recentActivity: Array<{
    id: string;
    type: 'ROOM_JOIN' | 'ROOM_CREATE' | 'BID' | 'PURCHASE';
    description: string;
    timestamp: Date;
  }>;
}

export async function getUserDashboard(userId: string): Promise<UserDashboardData> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      username: true,
      role: true,
      avatarUrl: true,
      bio: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new Error('User not found');
  }

  // 1. Available public rooms
  const publicRooms = await prisma.room.findMany({
    where: {
      visibility: 'PUBLIC',
      status: { in: ['WAITING', 'REGISTRATION_CLOSED', 'AUCTION_READY', 'AUCTION_ACTIVE', 'TRADING'] },
    },
    take: 10,
    orderBy: { createdAt: 'desc' },
    include: {
      admin: { select: { username: true } },
      teams: { select: { id: true } },
    },
  });

  // 2. Joined rooms
  // (Practice auctions against AI teams are left out of the dashboard.)
  const joinedMemberships = await prisma.roomMembership.findMany({
    where: { userId, room: { isDemo: false } },
    include: {
      room: {
        include: {
          teams: {
            where: {
              members: { some: { userId } },
            },
            select: { name: true },
          },
        },
      },
    },
    orderBy: { joinedAt: 'desc' },
  });

  // 3. Rooms created by this user
  const createdRooms = await prisma.room.findMany({
    where: { adminId: userId, isDemo: false },
    include: {
      teams: { select: { id: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  // 4. Current team memberships
  const teamMembers = await prisma.teamMember.findMany({
    where: { userId, team: { room: { isDemo: false } } },
    include: {
      team: {
        include: {
          room: { select: { id: true, name: true, code: true } },
          squad: { select: { id: true } },
        },
      },
    },
  });

  // 5. Recent activity
  const recentPurchases = await prisma.playerPurchase.findMany({
    where: {
      room: { isDemo: false },
      team: {
        members: { some: { userId } },
      },
    },
    include: {
      player: { select: { name: true } },
      team: { select: { name: true } },
    },
    take: 5,
    orderBy: { purchasedAt: 'desc' },
  });

  const recentActivity = recentPurchases.map((p) => ({
    id: p.id,
    type: 'PURCHASE' as const,
    description: `Team ${p.team.name} signed ${p.player.name} for $${p.price.toFixed(1)}M`,
    timestamp: p.purchasedAt,
  }));

  return {
    user: user as AuthUser,
    availableRooms: publicRooms.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      status: r.status,
      visibility: r.visibility,
      maxTeams: r.maxTeams,
      teamCount: r.teams.length,
      adminUsername: r.admin.username,
      createdAt: r.createdAt,
    })),
    joinedRooms: joinedMemberships.map((m) => ({
      id: m.room.id,
      code: m.room.code,
      name: m.room.name,
      status: m.room.status,
      visibility: m.room.visibility,
      role: m.role,
      joinedAt: m.joinedAt,
      teamName: m.room.teams[0]?.name || null,
    })),
    createdRooms: createdRooms.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      status: r.status,
      visibility: r.visibility,
      teamCount: r.teams.length,
      createdAt: r.createdAt,
    })),
    teamMemberships: teamMembers.map((tm) => ({
      teamId: tm.team.id,
      teamName: tm.team.name,
      role: tm.role,
      roomName: tm.team.room.name,
      roomCode: tm.team.room.code,
      roomId: tm.team.room.id,
      purse: tm.team.purse,
      playerCount: tm.team.squad.length,
    })),
    recentActivity,
  };
}

export async function updateUserProfile(
  userId: string,
  input: { username?: string; avatarUrl?: string; bio?: string }
): Promise<AuthUser> {
  if (input.username) {
    const existing = await prisma.user.findFirst({
      where: {
        username: input.username.trim(),
        NOT: { id: userId },
      },
    });
    if (existing) {
      throw new Error('This username is already taken');
    }
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.username ? { username: input.username.trim() } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl || null } : {}),
      ...(input.bio !== undefined ? { bio: input.bio || null } : {}),
    },
    select: {
      id: true,
      email: true,
      username: true,
      role: true,
      avatarUrl: true,
      bio: true,
      createdAt: true,
    },
  });

  return updated as AuthUser;
}
