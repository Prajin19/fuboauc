import { prisma } from '@/lib/prisma';
import { userPresence } from './user-presence.service';
import {
  ConversationSummary,
  ConversationDetailResponse,
  DirectMessageDto,
} from './types';

export class MessagingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessagingValidationError';
  }
}

export class MessagingAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessagingAuthorizationError';
  }
}

export class MessagingNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessagingNotFoundError';
  }
}

/**
 * Get or create a 1-on-1 direct conversation with canonical user ordering.
 * Enforces user1Id < user2Id to guarantee 1:1 conversation uniqueness.
 * Prevents self-messaging.
 */
export async function getOrCreateConversation(
  userAId: string,
  userBId: string
) {
  if (!userAId || !userBId) {
    throw new MessagingValidationError('Both user IDs are required');
  }

  if (userAId === userBId) {
    throw new MessagingValidationError('Cannot create a conversation with yourself');
  }

  // Verify target user exists
  const targetUser = await prisma.user.findUnique({
    where: { id: userBId },
    select: { id: true, username: true, avatarUrl: true, bio: true },
  });

  if (!targetUser) {
    throw new MessagingNotFoundError(`User with ID ${userBId} not found`);
  }

  // Canonical ordering
  const [user1Id, user2Id] = userAId < userBId ? [userAId, userBId] : [userBId, userAId];

  // Upsert conversation
  const conversation = await prisma.directConversation.upsert({
    where: {
      user1Id_user2Id: {
        user1Id,
        user2Id,
      },
    },
    create: {
      user1Id,
      user2Id,
    },
    update: {},
    include: {
      user1: { select: { id: true, username: true, avatarUrl: true, bio: true } },
      user2: { select: { id: true, username: true, avatarUrl: true, bio: true } },
    },
  });

  const otherUser = conversation.user1Id === userAId ? conversation.user2 : conversation.user1;

  return {
    id: conversation.id,
    user1Id: conversation.user1Id,
    user2Id: conversation.user2Id,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    otherUser: {
      ...otherUser,
      isOnline: userPresence.isOnline(otherUser.id),
    },
  };
}

/**
 * Send a direct message in a conversation.
 * Verifies that the sender is an authorized participant.
 */
export async function sendDirectMessage(
  senderId: string,
  conversationId: string,
  content: string
): Promise<{ message: DirectMessageDto; recipientId: string }> {
  const trimmed = (content || '').trim();
  if (!trimmed) {
    throw new MessagingValidationError('Message content cannot be empty');
  }

  if (trimmed.length > 1000) {
    throw new MessagingValidationError('Message cannot exceed 1000 characters');
  }

  const conversation = await prisma.directConversation.findUnique({
    where: { id: conversationId },
  });

  if (!conversation) {
    throw new MessagingNotFoundError(`Conversation with ID ${conversationId} not found`);
  }

  if (conversation.user1Id !== senderId && conversation.user2Id !== senderId) {
    throw new MessagingAuthorizationError('You are not an authorized participant in this conversation');
  }

  const recipientId = conversation.user1Id === senderId ? conversation.user2Id : conversation.user1Id;
  const now = new Date();

  const [message] = await prisma.$transaction([
    prisma.directMessage.create({
      data: {
        conversationId,
        senderId,
        content: trimmed,
        createdAt: now,
      },
      include: {
        sender: {
          select: {
            id: true,
            username: true,
            avatarUrl: true,
            bio: true,
          },
        },
      },
    }),
    prisma.directConversation.update({
      where: { id: conversationId },
      data: { updatedAt: now },
    }),
  ]);

  return {
    message: {
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      content: message.content,
      readAt: message.readAt ? message.readAt.toISOString() : null,
      createdAt: message.createdAt.toISOString(),
      sender: {
        id: message.sender.id,
        username: message.sender.username,
        avatarUrl: message.sender.avatarUrl,
        bio: message.sender.bio,
        isOnline: userPresence.isOnline(message.sender.id),
      },
    },
    recipientId,
  };
}

/**
 * Retrieve messages for a direct conversation.
 * Verifies participant authorization.
 */
export async function getConversationMessages(
  userId: string,
  conversationId: string,
  options?: { limit?: number; cursor?: string }
): Promise<ConversationDetailResponse> {
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);

  const conversation = await prisma.directConversation.findUnique({
    where: { id: conversationId },
    include: {
      user1: { select: { id: true, username: true, avatarUrl: true, bio: true } },
      user2: { select: { id: true, username: true, avatarUrl: true, bio: true } },
    },
  });

  if (!conversation) {
    throw new MessagingNotFoundError(`Conversation with ID ${conversationId} not found`);
  }

  if (conversation.user1Id !== userId && conversation.user2Id !== userId) {
    throw new MessagingAuthorizationError('You are not authorized to view this conversation');
  }

  const otherUser = conversation.user1Id === userId ? conversation.user2 : conversation.user1;

  const messages = await prisma.directMessage.findMany({
    where: { conversationId },
    take: limit,
    ...(options?.cursor ? { skip: 1, cursor: { id: options.cursor } } : {}),
    orderBy: { createdAt: 'asc' },
    include: {
      sender: {
        select: {
          id: true,
          username: true,
          avatarUrl: true,
          bio: true,
        },
      },
    },
  });

  return {
    conversationId: conversation.id,
    otherUser: {
      ...otherUser,
      isOnline: userPresence.isOnline(otherUser.id),
    },
    messages: messages.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      content: m.content,
      readAt: m.readAt ? m.readAt.toISOString() : null,
      createdAt: m.createdAt.toISOString(),
      sender: {
        id: m.sender.id,
        username: m.sender.username,
        avatarUrl: m.sender.avatarUrl,
        bio: m.sender.bio,
        isOnline: userPresence.isOnline(m.sender.id),
      },
    })),
  };
}

/**
 * Marks unread messages in a conversation as read.
 * Only marks messages sent by the other party.
 */
export async function markConversationAsRead(
  userId: string,
  conversationId: string
): Promise<{ count: number; otherUserId: string }> {
  const conversation = await prisma.directConversation.findUnique({
    where: { id: conversationId },
  });

  if (!conversation) {
    throw new MessagingNotFoundError(`Conversation with ID ${conversationId} not found`);
  }

  if (conversation.user1Id !== userId && conversation.user2Id !== userId) {
    throw new MessagingAuthorizationError('You are not authorized in this conversation');
  }

  const otherUserId = conversation.user1Id === userId ? conversation.user2Id : conversation.user1Id;

  const result = await prisma.directMessage.updateMany({
    where: {
      conversationId,
      senderId: { not: userId },
      readAt: null,
    },
    data: {
      readAt: new Date(),
    },
  });

  return {
    count: result.count,
    otherUserId,
  };
}

/**
 * Get all conversations for a user with unread counts and last message snippet.
 */
export async function getUserConversations(userId: string): Promise<ConversationSummary[]> {
  const conversations = await prisma.directConversation.findMany({
    where: {
      OR: [{ user1Id: userId }, { user2Id: userId }],
    },
    orderBy: { updatedAt: 'desc' },
    include: {
      user1: { select: { id: true, username: true, avatarUrl: true, bio: true } },
      user2: { select: { id: true, username: true, avatarUrl: true, bio: true } },
      messages: {
        take: 1,
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  // Calculate unread counts per conversation in parallel
  const summaries = await Promise.all(
    conversations.map(async (conv) => {
      const otherUser = conv.user1Id === userId ? conv.user2 : conv.user1;
      const lastMsg = conv.messages[0] || null;

      const unreadCount = await prisma.directMessage.count({
        where: {
          conversationId: conv.id,
          senderId: { not: userId },
          readAt: null,
        },
      });

      return {
        id: conv.id,
        otherUser: {
          ...otherUser,
          isOnline: userPresence.isOnline(otherUser.id),
        },
        lastMessage: lastMsg
          ? {
              id: lastMsg.id,
              content: lastMsg.content,
              createdAt: lastMsg.createdAt.toISOString(),
              senderId: lastMsg.senderId,
              isRead: Boolean(lastMsg.readAt),
            }
          : null,
        unreadCount,
        updatedAt: conv.updatedAt.toISOString(),
      };
    })
  );

  return summaries;
}

/**
 * Returns the total count of unread direct messages for a user across all conversations.
 */
export async function getTotalUnreadCount(userId: string): Promise<number> {
  return prisma.directMessage.count({
    where: {
      conversation: {
        OR: [{ user1Id: userId }, { user2Id: userId }],
      },
      senderId: { not: userId },
      readAt: null,
    },
  });
}
