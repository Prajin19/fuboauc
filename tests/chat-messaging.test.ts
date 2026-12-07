import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/auth';
import {
  sendRoomMessage,
  getRoomMessages,
  markRoomChatAsRead,
  getRoomUnreadCount,
  ChatValidationError,
  ChatAuthorizationError,
  ChatNotFoundError,
} from '../src/modules/chat/room-chat.service';
import {
  getOrCreateConversation,
  sendDirectMessage,
  getConversationMessages,
  markConversationAsRead,
  getUserConversations,
  getTotalUnreadCount,
  MessagingValidationError,
  MessagingAuthorizationError,
  MessagingNotFoundError,
} from '../src/modules/messaging/direct-message.service';
import { searchUsers } from '../src/modules/messaging/user-search.service';
import { userPresence } from '../src/modules/messaging/user-presence.service';

describe('Phase 6 — Real-Time Room Chat and Private Messaging Tests', () => {
  let userA: any;
  let userB: any;
  let userC: any; // Non-member / third party
  let room1: any;
  let room2: any;

  beforeAll(async () => {
    // Users and rooms below are created fresh for this file, so there is nothing of
    // ours to pre-clean. (No global deletes: other test files run in parallel and own
    // their own messages and conversations.)
    userPresence.clear();

    const passwordHash = await hashPassword('Password123!');
    const timestamp = Date.now();

    // Create 3 test users
    userA = await prisma.user.create({
      data: {
        email: `chat_user_a_${timestamp}@arena.test`,
        username: `manager_a_${timestamp}`,
        passwordHash,
        bio: 'Tactical mastermind for Team A',
      },
    });

    userB = await prisma.user.create({
      data: {
        email: `chat_user_b_${timestamp}@arena.test`,
        username: `manager_b_${timestamp}`,
        passwordHash,
        bio: 'Aggressive bidder for Team B',
      },
    });

    userC = await prisma.user.create({
      data: {
        email: `chat_user_c_${timestamp}@arena.test`,
        username: `manager_c_${timestamp}`,
        passwordHash,
        bio: 'Independent analyst',
      },
    });

    // Create 2 test rooms
    room1 = await prisma.room.create({
      data: {
        code: `R1${timestamp.toString().slice(-4)}`,
        name: 'Champions League Arena',
        adminId: userA.id,
        members: {
          create: [
            { userId: userA.id, role: 'ADMIN' },
            { userId: userB.id, role: 'MEMBER' },
          ],
        },
      },
    });

    room2 = await prisma.room.create({
      data: {
        code: `R2${timestamp.toString().slice(-4)}`,
        name: 'Europa Super Arena',
        adminId: userC.id,
        members: {
          create: [{ userId: userC.id, role: 'ADMIN' }],
        },
      },
    });
  });

  afterAll(async () => {
    userPresence.clear();
    // Delete only rows created by this file: conversations involving our users and
    // messages in our rooms.
    const ourUserIds = [userA, userB, userC].filter(Boolean).map((u: any) => u.id);
    const ourRoomIds = [room1, room2].filter(Boolean).map((r: any) => r.id);
    const ourConversations = { OR: [{ user1Id: { in: ourUserIds } }, { user2Id: { in: ourUserIds } }] };
    await prisma.directMessage.deleteMany({ where: { conversation: ourConversations } });
    await prisma.directConversation.deleteMany({ where: ourConversations });
    await prisma.roomMessage.deleteMany({ where: { roomId: { in: ourRoomIds } } });
    if (room1) await prisma.room.delete({ where: { id: room1.id } }).catch(() => {});
    if (room2) await prisma.room.delete({ where: { id: room2.id } }).catch(() => {});
    if (userA) await prisma.user.delete({ where: { id: userA.id } }).catch(() => {});
    if (userB) await prisma.user.delete({ where: { id: userB.id } }).catch(() => {});
    if (userC) await prisma.user.delete({ where: { id: userC.id } }).catch(() => {});
  });

  // ==========================================
  // SECTION 1: ROOM-WIDE GROUP CHAT
  // ==========================================
  describe('1. Room-Wide Group Chat', () => {
    it('should successfully send and persist a room message by an authorized member', async () => {
      const msg = await sendRoomMessage(userA.id, room1.code, 'Welcome to the auction arena, managers!');

      expect(msg).toBeDefined();
      expect(msg.content).toBe('Welcome to the auction arena, managers!');
      expect(msg.roomId).toBe(room1.id);
      expect(msg.userId).toBe(userA.id);
      expect(msg.user.username).toBe(userA.username);
    });

    it('should reject empty or whitespace-only messages', async () => {
      await expect(sendRoomMessage(userA.id, room1.code, '')).rejects.toThrow(ChatValidationError);
      await expect(sendRoomMessage(userA.id, room1.code, '   ')).rejects.toThrow(ChatValidationError);
    });

    it('should reject messages exceeding maximum character limit (1000 chars)', async () => {
      const hugeMsg = 'A'.repeat(1001);
      await expect(sendRoomMessage(userA.id, room1.code, hugeMsg)).rejects.toThrow(ChatValidationError);
    });

    it('should reject message from a user who is not a member of the room (Authorization Boundary)', async () => {
      // User C is NOT a member of room1
      await expect(
        sendRoomMessage(userC.id, room1.code, 'Unauthorized message attempt!')
      ).rejects.toThrow(ChatAuthorizationError);
    });

    it('should enforce strict room isolation (Messages in Room 1 not visible in Room 2)', async () => {
      // User B sends message in Room 1
      await sendRoomMessage(userB.id, room1.code, 'Room 1 tactical secret');

      // User C views Room 2 messages
      const room2Messages = await getRoomMessages(userC.id, room2.code);
      expect(room2Messages.messages.some((m) => m.content === 'Room 1 tactical secret')).toBe(false);

      // User A views Room 1 messages
      const room1Messages = await getRoomMessages(userA.id, room1.code);
      expect(room1Messages.messages.some((m) => m.content === 'Room 1 tactical secret')).toBe(true);
    });

    it('should track unread message count and mark room chat as read', async () => {
      // Reset User B's last read timestamp to before the messages
      await prisma.roomMembership.update({
        where: { roomId_userId: { roomId: room1.id, userId: userB.id } },
        data: { lastReadChatAt: new Date(Date.now() - 60000) },
      });

      // User A sends a new message
      await sendRoomMessage(userA.id, room1.code, 'Attention: Round 1 starting soon!');

      // User B should have at least 1 unread message
      const unreadBefore = await getRoomUnreadCount(userB.id, room1.code);
      expect(unreadBefore).toBeGreaterThanOrEqual(1);

      // User B marks room chat as read
      await markRoomChatAsRead(userB.id, room1.code);

      // User B unread count should now be 0
      const unreadAfter = await getRoomUnreadCount(userB.id, room1.code);
      expect(unreadAfter).toBe(0);
    });
  });

  // ==========================================
  // SECTION 2: 1-ON-1 PRIVATE MESSAGING (DM)
  // ==========================================
  describe('2. One-to-One Private Messaging', () => {
    let conversationId: string;

    it('should create a direct conversation with canonical user ordering', async () => {
      // Both (userA, userB) and (userB, userA) should yield the identical conversation ID
      const conv1 = await getOrCreateConversation(userA.id, userB.id);
      const conv2 = await getOrCreateConversation(userB.id, userA.id);

      expect(conv1.id).toBe(conv2.id);
      expect(conv1.user1Id < conv1.user2Id).toBe(true);
      conversationId = conv1.id;
    });

    it('should reject self-messaging attempts', async () => {
      await expect(getOrCreateConversation(userA.id, userA.id)).rejects.toThrow(
        MessagingValidationError
      );
    });

    it('should send and deliver direct message between participants', async () => {
      const { message, recipientId } = await sendDirectMessage(
        userA.id,
        conversationId,
        'Hey Manager B, interested in trading your striker?'
      );

      expect(message).toBeDefined();
      expect(message.content).toBe('Hey Manager B, interested in trading your striker?');
      expect(message.senderId).toBe(userA.id);
      expect(recipientId).toBe(userB.id);
      expect(message.readAt).toBeNull();
    });

    it('should prevent non-participants from sending messages in another private conversation', async () => {
      // User C tries to inject a message into User A & B's conversation
      await expect(
        sendDirectMessage(userC.id, conversationId, 'Impostor message')
      ).rejects.toThrow(MessagingAuthorizationError);
    });

    it('should prevent non-participants from viewing another private conversation (Privacy Isolation)', async () => {
      // User C attempts to view User A & B's conversation
      await expect(getConversationMessages(userC.id, conversationId)).rejects.toThrow(
        MessagingAuthorizationError
      );
    });

    it('should mark received messages as read and verify read receipts', async () => {
      // User B reads the conversation
      const result = await markConversationAsRead(userB.id, conversationId);
      expect(result.count).toBeGreaterThanOrEqual(1);
      expect(result.otherUserId).toBe(userA.id);

      // Verify that message now has readAt populated
      const detail = await getConversationMessages(userA.id, conversationId);
      const lastMsg = detail.messages[detail.messages.length - 1];
      expect(lastMsg.readAt).not.toBeNull();
    });

    it('should correctly calculate total unread direct messages count for a user', async () => {
      // User B sends a fresh message to User A
      await sendDirectMessage(userB.id, conversationId, 'I am open to offers!');

      const unreadForA = await getTotalUnreadCount(userA.id);
      expect(unreadForA).toBeGreaterThanOrEqual(1);

      // User A marks conversation as read
      await markConversationAsRead(userA.id, conversationId);

      const unreadForAAfter = await getTotalUnreadCount(userA.id);
      expect(unreadForAAfter).toBe(0);
    });

    it('should retrieve conversation summaries for user dashboard/messenger', async () => {
      const summaries = await getUserConversations(userA.id);
      expect(summaries.length).toBeGreaterThanOrEqual(1);

      const target = summaries.find((s) => s.id === conversationId);
      expect(target).toBeDefined();
      expect(target?.otherUser.id).toBe(userB.id);
      expect(target?.lastMessage?.content).toBe('I am open to offers!');
    });
  });

  // ==========================================
  // SECTION 3: USER SEARCH & DISCOVERY
  // ==========================================
  describe('3. User Search & Discovery', () => {
    it('should find users by username and exclude the calling user', async () => {
      const results = await searchUsers(userA.id, 'manager');
      expect(results.length).toBeGreaterThanOrEqual(2);

      // Should contain User B and User C, but NEVER User A
      expect(results.some((u) => u.id === userA.id)).toBe(false);
      expect(results.some((u) => u.id === userB.id)).toBe(true);
      expect(results.some((u) => u.id === userC.id)).toBe(true);
    });

    it('should return safe public fields only without exposing passwords or emails', async () => {
      const results = await searchUsers(userA.id, userB.username);
      expect(results.length).toBe(1);

      const user = results[0];
      expect(user.username).toBe(userB.username);
      expect((user as any).passwordHash).toBeUndefined();
      expect((user as any).email).toBeUndefined();
    });
  });

  // ==========================================
  // SECTION 4: REAL-TIME PRESENCE TRACKING
  // ==========================================
  describe('4. User Presence Tracking', () => {
    it('should transition to online on first socket connection', () => {
      const transitioned = userPresence.connect('test_user_1', 'socket_1');
      expect(transitioned).toBe(true);
      expect(userPresence.isOnline('test_user_1')).toBe(true);
    });

    it('should maintain online status across multiple browser tabs (multi-socket)', () => {
      // Second tab connects
      const transitioned = userPresence.connect('test_user_1', 'socket_2');
      expect(transitioned).toBe(false); // Already online
      expect(userPresence.isOnline('test_user_1')).toBe(true);

      // One tab closes
      const transitionedToOffline = userPresence.disconnect('test_user_1', 'socket_1');
      expect(transitionedToOffline).toBe(false); // Still has socket_2 active
      expect(userPresence.isOnline('test_user_1')).toBe(true);
    });

    it('should transition to offline when last socket disconnects', () => {
      const transitionedToOffline = userPresence.disconnect('test_user_1', 'socket_2');
      expect(transitionedToOffline).toBe(true);
      expect(userPresence.isOnline('test_user_1')).toBe(false);
    });

    it('should return correct online status map for multiple users', () => {
      userPresence.connect('user_alpha', 'sock_a');
      const statusMap = userPresence.getOnlineStatusMap(['user_alpha', 'user_beta']);

      expect(statusMap['user_alpha']).toBe(true);
      expect(statusMap['user_beta']).toBe(false);
    });
  });
});
