import { prisma } from '@/lib/prisma';
import { userPresence } from './user-presence.service';
import { UserSummary } from './types';

/**
 * Searches users by username for direct messaging discovery.
 * Prevents returning the calling user.
 * Never leaks sensitive fields (passwords, emails, tokens).
 */
export async function searchUsers(
  currentUserId: string,
  query: string,
  limit = 20
): Promise<UserSummary[]> {
  const trimmed = (query || '').trim();

  const users = await prisma.user.findMany({
    where: {
      id: { not: currentUserId },
      isBot: false, // AI managers of practice auctions are not people to message
      ...(trimmed
        ? {
            username: {
              contains: trimmed,
              mode: 'insensitive',
            },
          }
        : {}),
    },
    take: Math.min(Math.max(limit, 1), 50),
    select: {
      id: true,
      username: true,
      avatarUrl: true,
      bio: true,
    },
    orderBy: {
      username: 'asc',
    },
  });

  return users.map((u) => ({
    id: u.id,
    username: u.username,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    isOnline: userPresence.isOnline(u.id),
  }));
}
