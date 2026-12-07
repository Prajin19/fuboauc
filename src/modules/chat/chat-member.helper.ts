/**
 * Helper to safely resolve room member identities for chat and participant views.
 * Handles both nested user objects (member.user.{id, username, avatarUrl})
 * and flattened properties (member.{userId, username, avatarUrl}), with safe fallbacks
 * for deleted, null, or missing user relations.
 */

export interface RawRoomMember {
  id?: string;
  userId?: string;
  username?: string;
  avatarUrl?: string | null;
  role?: string;
  joinedAt?: string | Date;
  teamId?: string | null;
  teamName?: string | null;
  user?: {
    id?: string;
    username?: string;
    avatarUrl?: string | null;
  } | null;
  team?: {
    id: string;
    name: string;
  } | null;
}

export interface ResolvedRoomMember extends RawRoomMember {
  resolvedId: string;
  resolvedUsername: string;
  resolvedAvatarUrl: string | null;
  role: string;
}

/**
 * Resolves an individual room member record to a safe, normalized structure.
 * Returns null if no valid user identity (user.id or userId) can be found.
 */
export function resolveRoomMember(member: RawRoomMember | null | undefined): ResolvedRoomMember | null {
  if (!member) return null;

  const resolvedId = member.user?.id ?? member.userId;
  if (!resolvedId || typeof resolvedId !== 'string' || !resolvedId.trim()) {
    return null;
  }

  const resolvedUsername =
    member.user?.username?.trim() ||
    member.username?.trim() ||
    'Unknown User';

  const resolvedAvatarUrl = member.user?.avatarUrl ?? member.avatarUrl ?? null;
  const role = member.role ?? 'MEMBER';

  return {
    ...member,
    resolvedId: resolvedId.trim(),
    resolvedUsername,
    resolvedAvatarUrl,
    role,
  };
}

/**
 * Filters and resolves an array of room members, removing any records
 * that lack a valid user identity and normalizing display properties.
 */
export function resolveRoomMembers(members: (RawRoomMember | null | undefined)[] | null | undefined): ResolvedRoomMember[] {
  if (!Array.isArray(members)) return [];

  return members
    .map(resolveRoomMember)
    .filter((m): m is ResolvedRoomMember => m !== null);
}
