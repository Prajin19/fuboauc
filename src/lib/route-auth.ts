import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/modules/auth/service';
import type { AuthUser } from '@/modules/auth/types';

/**
 * Shared REST authorization for private room data.
 *
 * Identity comes from the existing `arena_token` session cookie via getCurrentUser
 * (JWT signature/expiry + active Session row). Room membership uses the existing
 * RoomMembership records. Order of checks (never reveals more than necessary):
 *   no valid session      -> 401
 *   room does not exist   -> 404
 *   not a room member     -> 403   (requireRoomMember only)
 */

export interface RoomRef {
  id: string;
  code: string;
  name: string;
  adminId: string;
  visibility: string;
  status: string;
  maxTeams: number;
}

export type RoomAccess =
  | { ok: true; user: AuthUser; room: RoomRef; isMember: boolean; isAdmin: boolean }
  | { ok: false; response: NextResponse };

const ROOM_SELECT = {
  id: true,
  code: true,
  name: true,
  adminId: true,
  visibility: true,
  status: true,
  maxTeams: true,
} as const;

export function jsonError(status: number, error: string): NextResponse {
  return NextResponse.json({ success: false, error }, { status });
}

/** Authenticated user for this request, or null. */
export async function getRequestUser(req: NextRequest): Promise<AuthUser | null> {
  const token = req.cookies.get('arena_token')?.value;
  if (!token) return null;
  return getCurrentUser(token);
}

/** Looks a room up by invitation code (case-insensitive) or, as a fallback, by id. */
export async function findRoomRef(codeOrId: string): Promise<RoomRef | null> {
  if (!codeOrId || typeof codeOrId !== 'string') return null;
  const byCode = await prisma.room.findUnique({
    where: { code: codeOrId.toUpperCase().trim() },
    select: ROOM_SELECT,
  });
  if (byCode) return byCode;
  return prisma.room.findUnique({ where: { id: codeOrId }, select: ROOM_SELECT });
}

/**
 * Requires an authenticated user and an existing room. Does NOT require membership;
 * callers decide what a non-member may see (e.g. a minimal invitation preview).
 */
export async function requireRoomAccess(req: NextRequest, codeOrId: string): Promise<RoomAccess> {
  const user = await getRequestUser(req);
  if (!user) {
    return { ok: false, response: jsonError(401, 'Authentication required') };
  }

  const room = await findRoomRef(codeOrId);
  if (!room) {
    return { ok: false, response: jsonError(404, 'Room not found') };
  }

  const membership = await prisma.roomMembership.findUnique({
    where: { roomId_userId: { roomId: room.id, userId: user.id } },
    select: { id: true },
  });
  const isAdmin = room.adminId === user.id;

  return { ok: true, user, room, isMember: Boolean(membership) || isAdmin, isAdmin };
}

/** Requires an authenticated user who is a member (or the admin) of the room. */
export async function requireRoomMember(req: NextRequest, codeOrId: string): Promise<RoomAccess> {
  const access = await requireRoomAccess(req, codeOrId);
  if (!access.ok) return access;
  if (!access.isMember) {
    return { ok: false, response: jsonError(403, 'Forbidden: you are not a member of this room') };
  }
  return access;
}

/** 404 unless the team belongs to the given room (prevents cross-room teamId access). */
export async function requireTeamInRoom(teamId: string, roomId: string): Promise<NextResponse | null> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { roomId: true } });
  if (!team || team.roomId !== roomId) {
    return jsonError(404, 'Team not found in this room');
  }
  return null;
}

/** 404 unless the match belongs to a tournament of the given room. */
export async function requireMatchInRoom(matchId: string, roomId: string): Promise<NextResponse | null> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { tournament: { select: { roomId: true } } },
  });
  if (!match || match.tournament.roomId !== roomId) {
    return jsonError(404, 'Match not found in this room');
  }
  return null;
}

/**
 * Minimal room preview for authenticated non-members (invitation flow).
 * Shape-compatible with RoomDetails so the room page renders its "Join" view,
 * but contains no members, teams, purses, settings or admin identity.
 */
export async function buildRoomPreview(room: RoomRef) {
  const [memberCount, teamCount] = await Promise.all([
    prisma.roomMembership.count({ where: { roomId: room.id } }),
    prisma.team.count({ where: { roomId: room.id } }),
  ]);
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    visibility: room.visibility,
    status: room.status,
    maxTeams: room.maxTeams,
    memberCount,
    teamCount,
    isPreview: true,
    settings: null,
    members: [],
    teams: [],
    isCurrentUserAdmin: false,
    currentUserMembership: null,
  };
}
