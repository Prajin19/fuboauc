import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import {
  createRoom,
  getPublicRooms,
  getRoomByCode,
  joinRoomByCode,
  updateRoomSettings,
  updateRoomStatus,
  regenerateInvitationCode,
  removeRoomMember,
} from '../src/modules/rooms/service';
import {
  createTeam,
  joinTeam,
  leaveTeam,
  transferCaptaincy,
} from '../src/modules/teams/service';
import { RoomStatus, RoomVisibility } from '@prisma/client';

describe('Phase 2 — Auction Rooms & Team Formation Tests', () => {
  let adminUserId: string;
  let user2Id: string;
  let user3Id: string;
  let publicRoomCode: string;
  let publicRoomId: string;
  let privateRoomCode: string;
  let privateRoomId: string;

  beforeAll(async () => {
    // Register 3 test users
    const admin = await registerUser({
      email: `admin_${Date.now()}@arena.com`,
      username: `admin_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const u2 = await registerUser({
      email: `user2_${Date.now()}@arena.com`,
      username: `user2_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user2Id = u2.user.id;

    const u3 = await registerUser({
      email: `user3_${Date.now()}@arena.com`,
      username: `user3_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    user3Id = u3.user.id;
  });

  afterAll(async () => {
    // Clean up created rooms and users
    if (publicRoomId) {
      await prisma.room.deleteMany({ where: { id: publicRoomId } });
    }
    if (privateRoomId) {
      await prisma.room.deleteMany({ where: { id: privateRoomId } });
    }
    await prisma.user.deleteMany({
      where: { id: { in: [adminUserId, user2Id, user3Id] } },
    });
  });

  it('should create a public auction room with custom settings and default 7 players per round', async () => {
    const room = await createRoom(adminUserId, {
      name: 'Super Football League',
      description: 'Public test auction room',
      visibility: RoomVisibility.PUBLIC,
      maxTeams: 4,
      maxMembersPerTeam: 2,
      initialPurse: 120.0,
      playersPerRound: 7,
    });

    expect(room.id).toBeDefined();
    expect(room.code).toBeDefined();
    expect(room.code.length).toBe(6);

    publicRoomId = room.id;
    publicRoomCode = room.code;

    const details = await getRoomByCode(room.code, adminUserId);
    expect(details.name).toBe('Super Football League');
    expect(details.visibility).toBe('PUBLIC');
    expect(details.status).toBe(RoomStatus.WAITING);
    expect(details.settings?.initialPurse).toBe(120.0);
    expect(details.settings?.playersPerRound).toBe(7);
    expect(details.settings?.maxMembersPerTeam).toBe(2);
    expect(details.isCurrentUserAdmin).toBe(true);
    expect(details.members.length).toBe(1);
    expect(details.members[0].userId).toBe(adminUserId);
    expect(details.members[0].role).toBe('ADMIN');
  });

  it('should create a private room and ensure it is excluded from public directory discovery', async () => {
    const room = await createRoom(adminUserId, {
      name: 'Secret Football Arena',
      visibility: RoomVisibility.PRIVATE,
      maxTeams: 4,
    });

    privateRoomId = room.id;
    privateRoomCode = room.code;

    const publicRooms = await getPublicRooms();
    const foundPrivate = publicRooms.find((r) => r.code === privateRoomCode);
    expect(foundPrivate).toBeUndefined(); // Must not appear in public directory

    const foundPublic = publicRooms.find((r) => r.code === publicRoomCode);
    expect(foundPublic).toBeDefined();
  });

  it('should allow users to join a room using a valid invitation code', async () => {
    const result = await joinRoomByCode(user2Id, publicRoomCode);
    expect(result.success).toBe(true);

    const details = await getRoomByCode(publicRoomCode, user2Id);
    expect(details.members.length).toBe(2);
    expect(details.members.some((m) => m.userId === user2Id)).toBe(true);
    expect(details.currentUserMembership?.role).toBe('MEMBER');
  });

  it('should reject joining with an invalid room code', async () => {
    await expect(joinRoomByCode(user3Id, 'NONEXISTENT99')).rejects.toThrow(
      /invalid room invitation code/i
    );
  });

  it('should prevent duplicate membership when joining an already-joined room', async () => {
    const res = await joinRoomByCode(user2Id, publicRoomCode);
    expect(res.success).toBe(true);

    const details = await getRoomByCode(publicRoomCode);
    expect(details.members.filter((m) => m.userId === user2Id).length).toBe(1);
  });

  it('should allow room administrator to participate in a team', async () => {
    // Administrator creates a team
    const adminTeam = await createTeam(adminUserId, publicRoomId, {
      name: 'Admin Gladiators FC',
    });

    expect(adminTeam).toBeDefined();
    expect(adminTeam.captainId).toBe(adminUserId);
    expect(adminTeam.purse).toBe(120.0); // Inherited from room settings
  });

  it('should allow a regular member to create a collaborative team', async () => {
    const user2Team = await createTeam(user2Id, publicRoomId, {
      name: 'Red Strikers',
    });

    expect(user2Team).toBeDefined();
    expect(user2Team.captainId).toBe(user2Id);
  });

  it('should allow another member to join an existing collaborative team up to maxMembersPerTeam', async () => {
    // User3 joins the room first
    await joinRoomByCode(user3Id, publicRoomCode);

    // Find user2's team
    const roomDetails = await getRoomByCode(publicRoomCode);
    const redStrikers = roomDetails.teams.find((t) => t.name === 'Red Strikers');
    expect(redStrikers).toBeDefined();

    // User3 joins Red Strikers
    const joined = await joinTeam(user3Id, redStrikers!.id);
    expect(joined.role).toBe('MEMBER');

    const updated = await getRoomByCode(publicRoomCode);
    const teamAfterJoin = updated.teams.find((t) => t.id === redStrikers!.id);
    expect(teamAfterJoin?.members.length).toBe(2);

    // Now Red Strikers is at maxMembersPerTeam (2). If an extra user tries to join, it should fail.
    const u4 = await registerUser({
      email: `user4_${Date.now()}@arena.com`,
      username: `user4_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    await joinRoomByCode(u4.user.id, publicRoomCode);

    await expect(joinTeam(u4.user.id, redStrikers!.id)).rejects.toThrow(
      /maximum roster capacity/i
    );

    // Cleanup u4
    await prisma.user.delete({ where: { id: u4.user.id } });
  });

  it('should allow team captain to transfer captaincy to another team member', async () => {
    const roomDetails = await getRoomByCode(publicRoomCode);
    const redStrikers = roomDetails.teams.find((t) => t.name === 'Red Strikers')!;

    // Non-captain (user3) cannot transfer captaincy
    await expect(transferCaptaincy(user3Id, redStrikers.id, user2Id)).rejects.toThrow(
      /unauthorized/i
    );

    // Captain (user2) transfers to user3
    await transferCaptaincy(user2Id, redStrikers.id, user3Id);

    const updatedDetails = await getRoomByCode(publicRoomCode);
    const updatedTeam = updatedDetails.teams.find((t) => t.id === redStrikers.id)!;
    expect(updatedTeam.captainId).toBe(user3Id);
  });

  it('should allow administrator to regenerate invitation code', async () => {
    // Non-admin cannot regenerate code
    await expect(regenerateInvitationCode(user2Id, publicRoomId)).rejects.toThrow(
      /unauthorized/i
    );

    const newCode = await regenerateInvitationCode(adminUserId, publicRoomId);
    expect(newCode).toBeDefined();
    expect(newCode).not.toBe(publicRoomCode);

    publicRoomCode = newCode;
  });

  it('should enforce room lifecycle transition rules and prevent invalid transitions', async () => {
    // Status is currently WAITING
    // 1. Cannot jump directly from WAITING to AUCTION_READY
    await expect(updateRoomStatus(adminUserId, publicRoomId, RoomStatus.AUCTION_READY)).rejects.toThrow(
      /invalid state transition/i
    );

    // 2. Non-admin cannot change room status
    await expect(updateRoomStatus(user2Id, publicRoomId, RoomStatus.REGISTRATION_CLOSED)).rejects.toThrow(
      /unauthorized/i
    );

    // 3. Admin transitions WAITING -> REGISTRATION_CLOSED
    const status1 = await updateRoomStatus(adminUserId, publicRoomId, RoomStatus.REGISTRATION_CLOSED);
    expect(status1).toBe(RoomStatus.REGISTRATION_CLOSED);

    // 4. In REGISTRATION_CLOSED, new users cannot join the room
    const u5 = await registerUser({
      email: `user5_${Date.now()}@arena.com`,
      username: `user5_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    await expect(joinRoomByCode(u5.user.id, publicRoomCode)).rejects.toThrow(
      /not accepting new participants/i
    );
    await prisma.user.delete({ where: { id: u5.user.id } });

    // 5. Admin transitions REGISTRATION_CLOSED -> AUCTION_READY (succeeds since we have 2 teams)
    const status2 = await updateRoomStatus(adminUserId, publicRoomId, RoomStatus.AUCTION_READY);
    expect(status2).toBe(RoomStatus.AUCTION_READY);

    // 6. When AUCTION_READY, no new teams can be created
    await expect(createTeam(adminUserId, publicRoomId, { name: 'Late Team' })).rejects.toThrow(
      /cannot be created after auction readiness/i
    );
  });

  it('should allow room administrator to update room settings before readiness', async () => {
    // First step back to REGISTRATION_CLOSED to edit settings
    await updateRoomStatus(adminUserId, publicRoomId, RoomStatus.REGISTRATION_CLOSED);

    await updateRoomSettings(adminUserId, publicRoomId, {
      bidIncrement: 1.0,
      baseCountdownSeconds: 45,
    });

    const details = await getRoomByCode(publicRoomCode);
    expect(details.settings?.bidIncrement).toBe(1.0);
    expect(details.settings?.baseCountdownSeconds).toBe(45);
  });
});
