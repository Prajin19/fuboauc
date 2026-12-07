import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/auth';
import { getRoomByCode } from '../src/modules/rooms/service';
import {
  resolveRoomMember,
  resolveRoomMembers,
  RawRoomMember,
} from '../src/modules/chat/chat-member.helper';
import { RoomVisibility } from '@prisma/client';

describe('Fix 2 — Chat Member Structure & Identity Resolution Tests', () => {
  let adminUser: any;
  let regularUser: any;
  let testRoom: any;

  beforeAll(async () => {
    const timestamp = Date.now();
    const passwordHash = await hashPassword('Password123!');

    adminUser = await prisma.user.create({
      data: {
        email: `chat_adm_${timestamp}@test.arena`,
        username: `chat_adm_${timestamp.toString().slice(-6)}`,
        passwordHash,
        avatarUrl: 'https://example.com/avatar1.png',
      },
    });

    regularUser = await prisma.user.create({
      data: {
        email: `chat_reg_${timestamp}@test.arena`,
        username: `chat_reg_${timestamp.toString().slice(-6)}`,
        passwordHash,
        avatarUrl: null,
      },
    });

    testRoom = await prisma.room.create({
      data: {
        code: `CH${timestamp.toString().slice(-4)}`,
        name: 'Chat Member Structure Test Arena',
        visibility: RoomVisibility.PUBLIC,
        adminId: adminUser.id,
        members: {
          create: [
            { userId: adminUser.id, role: 'ADMIN' },
            { userId: regularUser.id, role: 'MEMBER' },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    if (testRoom) {
      await prisma.roomMembership.deleteMany({ where: { roomId: testRoom.id } });
      await prisma.room.deleteMany({ where: { id: testRoom.id } });
    }
    if (adminUser) {
      await prisma.user.deleteMany({ where: { id: adminUser.id } });
    }
    if (regularUser) {
      await prisma.user.deleteMany({ where: { id: regularUser.id } });
    }
  });

  it('1. should return normal membership with both flattened properties and nested user data', async () => {
    const roomDetails = await getRoomByCode(testRoom.code, adminUser.id);

    expect(roomDetails).toBeDefined();
    expect(roomDetails.members.length).toBe(2);

    const adminMember = roomDetails.members.find((m) => m.userId === adminUser.id);
    expect(adminMember).toBeDefined();

    // Check flattened properties
    expect(adminMember?.userId).toBe(adminUser.id);
    expect(adminMember?.username).toBe(adminUser.username);
    expect(adminMember?.avatarUrl).toBe('https://example.com/avatar1.png');
    expect(adminMember?.role).toBe('ADMIN');

    // Check nested user object
    expect(adminMember?.user).toBeDefined();
    expect(adminMember?.user?.id).toBe(adminUser.id);
    expect(adminMember?.user?.username).toBe(adminUser.username);
    expect(adminMember?.user?.avatarUrl).toBe('https://example.com/avatar1.png');

    // Ensure sensitive fields are not exposed
    expect((adminMember?.user as any)?.passwordHash).toBeUndefined();
    expect((adminMember?.user as any)?.email).toBeUndefined();
  });

  it('2. should resolve membership with flattened properties only (backward compatibility)', () => {
    const legacyMember: RawRoomMember = {
      id: 'mem_legacy_1',
      userId: 'user_flat_123',
      username: 'TacticalCoach',
      avatarUrl: 'https://example.com/flat.jpg',
      role: 'MEMBER',
    };

    const resolved = resolveRoomMember(legacyMember);
    expect(resolved).not.toBeNull();
    expect(resolved?.resolvedId).toBe('user_flat_123');
    expect(resolved?.resolvedUsername).toBe('TacticalCoach');
    expect(resolved?.resolvedAvatarUrl).toBe('https://example.com/flat.jpg');
    expect(resolved?.role).toBe('MEMBER');
  });

  it('3. should resolve membership with a null user relation safely without throwing', () => {
    const nullUserMember: RawRoomMember = {
      id: 'mem_null_user',
      userId: 'user_fallback_456',
      username: 'FallbackManager',
      avatarUrl: null,
      role: 'MEMBER',
      user: null,
    };

    const resolved = resolveRoomMember(nullUserMember);
    expect(resolved).not.toBeNull();
    expect(resolved?.resolvedId).toBe('user_fallback_456');
    expect(resolved?.resolvedUsername).toBe('FallbackManager');
    expect(resolved?.resolvedAvatarUrl).toBeNull();
  });

  it('4. should filter out membership records that have no valid user identity', () => {
    const invalidMemberNoId: RawRoomMember = {
      id: 'corrupt_mem',
      role: 'MEMBER',
      username: 'GhostUser',
    };

    const resolved = resolveRoomMember(invalidMemberNoId);
    expect(resolved).toBeNull();

    const emptyIdMember: RawRoomMember = {
      id: 'corrupt_mem_2',
      userId: '   ',
      role: 'MEMBER',
    };
    expect(resolveRoomMember(emptyIdMember)).toBeNull();
  });

  it('5. should provide a safe default display name when username is missing', () => {
    const noUsernameMember: RawRoomMember = {
      id: 'mem_anon',
      userId: 'user_anon_789',
      role: 'MEMBER',
      user: {
        id: 'user_anon_789',
        avatarUrl: null,
      },
    };

    const resolved = resolveRoomMember(noUsernameMember);
    expect(resolved).not.toBeNull();
    expect(resolved?.resolvedId).toBe('user_anon_789');
    expect(resolved?.resolvedUsername).toBe('Unknown User');
  });

  it('6. should handle empty or null membership arrays gracefully', () => {
    expect(resolveRoomMembers([])).toEqual([]);
    expect(resolveRoomMembers(null)).toEqual([]);
    expect(resolveRoomMembers(undefined)).toEqual([]);
  });

  it('7. should resolve multiple room members with mixed valid and invalid records', () => {
    const mixedRecords: (RawRoomMember | null)[] = [
      {
        id: '1',
        userId: 'u1',
        user: { id: 'u1', username: 'ManagerOne', avatarUrl: null },
      },
      null, // null entry
      {
        id: '2',
        role: 'MEMBER', // invalid: missing both user.id and userId
      },
      {
        id: '3',
        userId: 'u3',
        username: 'FlatManagerThree', // flattened only
      },
      {
        id: '4',
        user: { id: 'u4', username: 'NestedManagerFour', avatarUrl: 'https://avatar.png' }, // nested only
      },
    ];

    const resolved = resolveRoomMembers(mixedRecords);
    expect(resolved.length).toBe(3);
    expect(resolved[0].resolvedId).toBe('u1');
    expect(resolved[0].resolvedUsername).toBe('ManagerOne');
    expect(resolved[1].resolvedId).toBe('u3');
    expect(resolved[1].resolvedUsername).toBe('FlatManagerThree');
    expect(resolved[2].resolvedId).toBe('u4');
    expect(resolved[2].resolvedUsername).toBe('NestedManagerFour');
  });

  it('8. should correctly verify online presence with resolved user IDs', () => {
    const onlineSet = new Set<string>(['user_online_1', 'user_online_2']);

    const member1: RawRoomMember = {
      userId: 'user_online_1',
      username: 'OnlineUser1',
    };
    const member2: RawRoomMember = {
      user: { id: 'user_online_2', username: 'OnlineUser2', avatarUrl: null },
    };
    const member3: RawRoomMember = {
      userId: 'user_offline_3',
      username: 'OfflineUser3',
    };

    const resolved1 = resolveRoomMember(member1)!;
    const resolved2 = resolveRoomMember(member2)!;
    const resolved3 = resolveRoomMember(member3)!;

    expect(onlineSet.has(resolved1.resolvedId)).toBe(true);
    expect(onlineSet.has(resolved2.resolvedId)).toBe(true);
    expect(onlineSet.has(resolved3.resolvedId)).toBe(false);
  });

  it('9. should maintain existing room authorization behavior', async () => {
    // Admin user viewing room
    const adminView = await getRoomByCode(testRoom.code, adminUser.id);
    expect(adminView.isCurrentUserAdmin).toBe(true);
    expect(adminView.currentUserMembership?.role).toBe('ADMIN');

    // Regular user viewing room
    const regularView = await getRoomByCode(testRoom.code, regularUser.id);
    expect(regularView.isCurrentUserAdmin).toBe(false);
    expect(regularView.currentUserMembership?.role).toBe('MEMBER');

    // Non-member viewing room
    const nonMemberView = await getRoomByCode(testRoom.code, 'non-existent-user-id');
    expect(nonMemberView.isCurrentUserAdmin).toBe(false);
    expect(nonMemberView.currentUserMembership).toBeNull();

    // Invalid code throws 'Room not found'
    await expect(getRoomByCode('NON_EXISTENT_CODE')).rejects.toThrow('Room not found');
  });
});
