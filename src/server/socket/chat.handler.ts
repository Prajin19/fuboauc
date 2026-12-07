import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  sendRoomMessage,
  markRoomChatAsRead,
  resolveRoom,
} from '@/modules/chat/room-chat.service';
import {
  sendDirectMessage,
  markConversationAsRead,
  getTotalUnreadCount,
} from '@/modules/messaging/direct-message.service';
import { userPresence } from '@/modules/messaging/user-presence.service';
import { prisma } from '@/lib/prisma';
import { getSocketUser } from './socket-auth';

/** Private per-user channel name. Only the owning, authenticated user may join it. */
export function userChannel(userId: string): string {
  return `user:${userId}`;
}

export function registerChatHandlers(io: SocketIOServer, socket: Socket) {
  // Identity comes exclusively from the verified handshake (JWT + active session).
  const authUser = getSocketUser(socket);
  const authenticatedUserId = authUser.userId;

  // Join the user's OWN private channel automatically and register presence.
  socket.join(userChannel(authenticatedUserId));
  const transitionedToOnline = userPresence.connect(authenticatedUserId, socket.id);
  if (transitionedToOnline) {
    io.emit('presence:update', { userId: authenticatedUserId, isOnline: true });
  }

  /**
   * Legacy explicit private-channel join (kept for client compatibility).
   * The payload is never trusted for identity: a socket can only ever be in its
   * own channel, and requesting another user's channel is rejected.
   */
  socket.on('join_user', (requestedUserId?: unknown) => {
    if (requestedUserId !== undefined && requestedUserId !== null && requestedUserId !== authenticatedUserId) {
      socket.emit('dm:error', { message: 'Forbidden: you can only subscribe to your own private channel.' });
      return;
    }
    socket.join(userChannel(authenticatedUserId));
  });

  /**
   * Room Chat: Join room channel
   */
  socket.on('chat:join-room', async (data: { roomId: string }) => {
    try {
      const room = await resolveRoom(data?.roomId);
      const membership = await prisma.roomMembership.findUnique({
        where: {
          roomId_userId: {
            roomId: room.id,
            userId: authenticatedUserId,
          },
        },
      });

      if (!membership) {
        socket.emit('chat:error', { message: 'You are not a member of this room.' });
        return;
      }

      socket.join(`room_chat:${room.id}`);
      socket.emit('chat:joined', { roomId: room.id, code: room.code, userId: authenticatedUserId });
    } catch (err: any) {
      socket.emit('chat:error', { message: err.message || 'Failed to join room chat' });
    }
  });

  /**
   * Room Chat: Leave room channel
   */
  socket.on('chat:leave-room', async (data: { roomId: string }) => {
    try {
      if (typeof data?.roomId === 'string') socket.leave(`room_chat:${data.roomId}`);
    } catch {
      // Ignore leave errors
    }
  });

  /**
   * Room Chat: Send message (membership enforced by sendRoomMessage)
   */
  socket.on('chat:send-message', async (data: { roomId: string; content: string }) => {
    try {
      const message = await sendRoomMessage(authenticatedUserId, data?.roomId, data?.content);

      // Broadcast to all participants in this room's chat channel
      io.to(`room_chat:${message.roomId}`).emit('chat:new-message', message);
    } catch (err: any) {
      socket.emit('chat:error', { message: err.message || 'Failed to send message' });
    }
  });

  /**
   * Room Chat: Typing Indicator — only for rooms whose chat channel this socket joined
   * (joining requires verified membership).
   */
  socket.on('chat:typing', (data: { roomId: string; isTyping: boolean }) => {
    if (typeof data?.roomId !== 'string') return;
    const channel = `room_chat:${data.roomId}`;
    if (!socket.rooms.has(channel)) return;
    socket.to(channel).emit('chat:user-typing', {
      roomId: data.roomId,
      userId: authenticatedUserId,
      isTyping: Boolean(data.isTyping),
    });
  });

  /**
   * Room Chat: Mark as read
   */
  socket.on('chat:mark-read', async (data: { roomId: string }) => {
    try {
      await markRoomChatAsRead(authenticatedUserId, data?.roomId);
    } catch {
      // Ignore read marking failure
    }
  });

  /**
   * Direct Messaging: Send message.
   * Sender = authenticated user; recipient is derived server-side from the
   * conversation (sendDirectMessage rejects non-participants).
   */
  socket.on('dm:send-message', async (data: { conversationId: string; content: string }) => {
    try {
      const { message, recipientId } = await sendDirectMessage(
        authenticatedUserId,
        data?.conversationId,
        data?.content
      );

      // Deliver message to both recipient and sender channels
      io.to(userChannel(recipientId)).emit('dm:new-message', message);
      io.to(userChannel(authenticatedUserId)).emit('dm:new-message', message);

      // Notify recipient about updated unread count
      const totalUnread = await getTotalUnreadCount(recipientId);
      io.to(userChannel(recipientId)).emit('dm:unread-updated', {
        totalUnread,
        conversationId: data.conversationId,
      });
    } catch (err: any) {
      socket.emit('dm:error', { message: err.message || 'Failed to send direct message' });
    }
  });

  /**
   * Direct Messaging: Mark conversation as read (participant check in service)
   */
  socket.on('dm:mark-read', async (data: { conversationId: string }) => {
    try {
      const { count, otherUserId } = await markConversationAsRead(authenticatedUserId, data?.conversationId);

      if (count > 0) {
        // Notify both parties that messages in this conversation have been read
        io.to(userChannel(otherUserId)).emit('dm:message-read', {
          conversationId: data.conversationId,
          readerId: authenticatedUserId,
        });

        // Notify user about decreased unread count
        const totalUnread = await getTotalUnreadCount(authenticatedUserId);
        socket.emit('dm:unread-updated', {
          totalUnread,
          conversationId: data.conversationId,
        });
      }
    } catch {
      // Ignore read errors
    }
  });

  /**
   * Direct Messaging: Typing indicator.
   * Only participants of the conversation may signal typing, and the recipient is
   * the conversation's other participant (client-supplied recipientId is ignored).
   */
  socket.on('dm:typing', async (data: { conversationId: string; recipientId?: string; isTyping: boolean }) => {
    try {
      if (typeof data?.conversationId !== 'string') return;
      const conversation = await prisma.directConversation.findUnique({
        where: { id: data.conversationId },
        select: { user1Id: true, user2Id: true },
      });
      if (!conversation) return;

      let recipientId: string | null = null;
      if (conversation.user1Id === authenticatedUserId) recipientId = conversation.user2Id;
      else if (conversation.user2Id === authenticatedUserId) recipientId = conversation.user1Id;
      if (!recipientId) return; // not a participant

      io.to(userChannel(recipientId)).emit('dm:user-typing', {
        conversationId: data.conversationId,
        senderId: authenticatedUserId,
        isTyping: Boolean(data.isTyping),
      });
    } catch {
      // Ignore typing errors
    }
  });

  /**
   * Disconnect cleanup
   */
  socket.on('disconnect', () => {
    const transitionedToOffline = userPresence.disconnect(authenticatedUserId, socket.id);
    if (transitionedToOffline) {
      io.emit('presence:update', { userId: authenticatedUserId, isOnline: false });
    }
  });
}
