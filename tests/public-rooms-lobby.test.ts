import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, getPublicRooms, joinRoomByCode, updateRoomStatus } from '../src/modules/rooms/service';
import { RoomStatus, RoomVisibility } from '@prisma/client';

/**
 * The public rooms directory lists only lobbies still waiting for players, and a room that has
 * left the lobby takes no new players (members keep their way in).
 */
describe('Public rooms: only lobbies waiting for players', () => {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const userIds: string[] = [];
  const roomIds: string[] = [];

  const newUser = async (name: string) => {
    const { user } = await registerUser({
      email: `${name}_${tag}@arena.com`,
      username: `${name}_${tag}`.slice(0, 20),
      password: 'Password123!',
    });
    userIds.push(user.id);
    return user.id;
  };

  const newRoom = async (adminId: string, label: string, extra: { maxTeams?: number; visibility?: RoomVisibility } = {}) => {
    const room = await createRoom(adminId, {
      name: `Lobby ${label} ${tag}`,
      visibility: extra.visibility ?? RoomVisibility.PUBLIC,
      maxTeams: extra.maxTeams ?? 4,
    });
    roomIds.push(room.id);
    return room;
  };

  const listed = async () => (await getPublicRooms({ search: tag })).map((r) => r.code);

  let adminId: string;

  beforeAll(async () => {
    adminId = await newUser('lobbyadm');
  });

  afterAll(async () => {
    await prisma.room.deleteMany({ where: { id: { in: roomIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it('lists a waiting public lobby, and drops it once registration closes', async () => {
    const room = await newRoom(adminId, 'closing');
    expect(await listed()).toContain(room.code);

    await updateRoomStatus(adminId, room.id, RoomStatus.REGISTRATION_CLOSED);
    expect(await listed()).not.toContain(room.code);

    // Back to the lobby: listed again.
    await updateRoomStatus(adminId, room.id, RoomStatus.WAITING);
    expect(await listed()).toContain(room.code);
  });

  it('never lists a room past the lobby, a private room or a practice room', async () => {
    const past: string[] = [];
    for (const status of [
      RoomStatus.AUCTION_READY,
      RoomStatus.AUCTION_ACTIVE,
      RoomStatus.TRADING,
      RoomStatus.TOURNAMENT,
      RoomStatus.COMPLETED,
    ]) {
      const room = await newRoom(adminId, status.toLowerCase());
      await prisma.room.update({ where: { id: room.id }, data: { status } });
      past.push(room.code);
    }
    const hidden = await newRoom(adminId, 'private', { visibility: RoomVisibility.PRIVATE });
    const demo = await newRoom(adminId, 'demo');
    await prisma.room.update({ where: { id: demo.id }, data: { isDemo: true } });

    const codes = await listed();
    for (const code of [...past, hidden.code, demo.code]) expect(codes).not.toContain(code);
  });

  it('drops a lobby whose every place is taken', async () => {
    // 2 teams of 1 manager: the admin and one more person fill it.
    const room = await newRoom(adminId, 'full', { maxTeams: 2 });
    expect(await listed()).toContain(room.code);

    await joinRoomByCode(await newUser('filler'), room.code);
    expect(await listed()).not.toContain(room.code);
  });

  it('turns new players away once the auction has started, but lets members back in', async () => {
    const room = await newRoom(adminId, 'started');
    const member = await newUser('member');
    await joinRoomByCode(member, room.code);

    await prisma.room.update({ where: { id: room.id }, data: { status: RoomStatus.AUCTION_ACTIVE } });

    const latecomer = await newUser('late');
    await expect(joinRoomByCode(latecomer, room.code)).rejects.toThrow(/not accepting new participants/i);
    expect(await prisma.roomMembership.count({ where: { roomId: room.id, userId: latecomer } })).toBe(0);

    await expect(joinRoomByCode(member, room.code)).resolves.toEqual({ success: true, roomId: room.id });
  });

  it('lets only one of two people racing for the last place in', async () => {
    const room = await newRoom(adminId, 'race', { maxTeams: 2 });
    const [a, b] = await Promise.all([newUser('racea'), newUser('raceb')]);

    const results = await Promise.allSettled([joinRoomByCode(a, room.code), joinRoomByCode(b, room.code)]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String(refused.reason?.message)).toMatch(/maximum participant capacity/i);
    expect(await prisma.roomMembership.count({ where: { roomId: room.id } })).toBe(2);
  });
});
