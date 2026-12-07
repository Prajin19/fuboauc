import { prisma } from '@/lib/prisma';
import { RoomMessageDto, RoomChatHistoryResponse } from './types';

export class ChatValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChatValidationError';
  }
}

export class ChatAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChatAuthorizationError';
  }
}

export class ChatNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChatNotFoundError';
  }
}

/**
 * Resolves a room by ID or Room Code
 */
export async function resolveRoom(roomCodeOrId: string) {
  const room = await prisma.room.findFirst({
    where: {
      OR: [{ id: roomCodeOrId }, { code: roomCodeOrId.toUpperCase() }],
    },
    select: {
      id: true,
      code: true,
      name: true,
      adminId: true,
    },
  });

  if (!room) {
    throw new ChatNotFoundError(`Room "${roomCodeOrId}" not found`);
  }

  return room;
}

/**
 * Send a message to a room chat
 * Validates room membership, empty/length constraints, and persists in DB.
 */
export async function sendRoomMessage(
  userId: string,
  roomCodeOrId: string,
  content: string
): Promise<RoomMessageDto> {
  const trimmed = (content || '').trim();
  if (!trimmed) {
    throw new ChatValidationError('Message content cannot be empty');
  }

  if (trimmed.length > 1000) {
    throw new ChatValidationError('Message cannot exceed 1000 characters');
  }

  const room = await resolveRoom(roomCodeOrId);

  // Verify membership
  const membership = await prisma.roomMembership.findUnique({
    where: {
      roomId_userId: {
        roomId: room.id,
        userId,
      },
    },
  });

  if (!membership) {
    throw new ChatAuthorizationError('You must be a member of this room to send messages');
  }

  // Create message and update sender's last read timestamp atomically
  const now = new Date();
  const [message] = await prisma.$transaction([
    prisma.roomMessage.create({
      data: {
        roomId: room.id,
        userId,
        content: trimmed,
        createdAt: now,
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            avatarUrl: true,
          },
        },
      },
    }),
    prisma.roomMembership.update({
      where: {
        roomId_userId: {
          roomId: room.id,
          userId,
        },
      },
      data: {
        lastReadChatAt: now,
      },
    }),
  ]);

  return {
    id: message.id,
    roomId: message.roomId,
    userId: message.userId,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
    user: {
      id: message.user.id,
      username: message.user.username,
      avatarUrl: message.user.avatarUrl,
    },
  };
}

/**
 * Get message history for a room
 * Enforces room membership privacy.
 */
export async function getRoomMessages(
  userId: string,
  roomCodeOrId: string,
  options?: { limit?: number; cursor?: string }
): Promise<RoomChatHistoryResponse> {
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
  const room = await resolveRoom(roomCodeOrId);

  // Verify membership
  const membership = await prisma.roomMembership.findUnique({
    where: {
      roomId_userId: {
        roomId: room.id,
        userId,
      },
    },
  });

  if (!membership) {
    throw new ChatAuthorizationError('You must be a member of this room to view chat messages');
  }

  const totalCount = await prisma.roomMessage.count({
    where: { roomId: room.id },
  });

  const messages = await prisma.roomMessage.findMany({
    where: { roomId: room.id },
    take: limit,
    ...(options?.cursor ? { skip: 1, cursor: { id: options.cursor } } : {}),
    orderBy: { createdAt: 'asc' },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          avatarUrl: true,
        },
      },
    },
  });

  const nextCursor = messages.length === limit ? messages[messages.length - 1].id : undefined;

  return {
    messages: messages.map((m) => ({
      id: m.id,
      roomId: m.roomId,
      userId: m.userId,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
      user: {
        id: m.user.id,
        username: m.user.username,
        avatarUrl: m.user.avatarUrl,
      },
    })),
    totalCount,
    hasMore: Boolean(nextCursor),
    nextCursor,
  };
}

/**
 * Mark room chat as read for a user
 */
export async function markRoomChatAsRead(userId: string, roomCodeOrId: string): Promise<void> {
  const room = await resolveRoom(roomCodeOrId);

  const membership = await prisma.roomMembership.findUnique({
    where: {
      roomId_userId: {
        roomId: room.id,
        userId,
      },
    },
  });

  if (!membership) {
    return;
  }

  await prisma.roomMembership.update({
    where: {
      roomId_userId: {
        roomId: room.id,
        userId,
      },
    },
    data: {
      lastReadChatAt: new Date(),
    },
  });
}

/**
 * Get count of unread room messages for a user
 */
export async function getRoomUnreadCount(userId: string, roomCodeOrId: string): Promise<number> {
  const room = await resolveRoom(roomCodeOrId);

  const membership = await prisma.roomMembership.findUnique({
    where: {
      roomId_userId: {
        roomId: room.id,
        userId,
      },
    },
  });

  if (!membership) {
    return 0;
  }

  const cutoff = membership.lastReadChatAt || membership.joinedAt;

  return prisma.roomMessage.count({
    where: {
      roomId: room.id,
      userId: { not: userId },
      createdAt: { gt: cutoff },
    },
  });
}
