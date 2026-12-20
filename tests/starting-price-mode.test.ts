import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, updateRoomStatus, joinRoomByCode, updateRoomSettings, getRoomByCode } from '../src/modules/rooms/service';
import { createRoomSchema, updateRoomSettingsSchema } from '../src/modules/rooms/schema';
import { createTeam } from '../src/modules/teams/service';
import { generateRoomAuctionPool, poolStartingPrice } from '../src/modules/auction/player-randomization.service';
import { initializeAuctionForRoom } from '../src/modules/auction/auction-state.service';
import { FLAT_STARTING_PRICE } from '../src/modules/players/rating-pricing';
import { stopLotTimer } from '../src/server/socket/auction-timer';
import { RoomStatus, RoomVisibility, StartingPriceMode } from '@prisma/client';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * Room setup option "Player Starting Price": each player's first lot opens at his catalog
 * (system) price, or every player opens at the flat $0.50M. Test DB only.
 */
const fx = createAuctionFixture('sp');
const extraUserIds: string[] = [];

/** A room with two teams, set up with the given starting-price mode (omitted = the default). */
async function roomWith(mode: StartingPriceMode | undefined, status: RoomStatus = RoomStatus.WAITING) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
  const admin = await registerUser({ email: `sp_ad_${stamp}@price.test`, username: `spad${stamp}`.slice(0, 20), password: 'Password123!' });
  const a = await registerUser({ email: `sp_a_${stamp}@price.test`, username: `spa${stamp}`.slice(0, 20), password: 'Password123!' });
  const b = await registerUser({ email: `sp_b_${stamp}@price.test`, username: `spb${stamp}`.slice(0, 20), password: 'Password123!' });
  extraUserIds.push(admin.user.id, a.user.id, b.user.id);
  const input = createRoomSchema.parse({
    name: `Price Room ${stamp}`.slice(0, 50),
    visibility: RoomVisibility.PRIVATE,
    maxTeams: 3, // the host counts towards the member cap (teams x managers)
    ...(mode ? { startingPriceMode: mode } : {}),
  });
  const room = await createRoom(admin.user.id, input);
  fx.roomIds.push(room.id);
  await joinRoomByCode(a.user.id, room.code);
  await joinRoomByCode(b.user.id, room.code);
  await createTeam(a.user.id, room.id, { name: `SA ${stamp}` });
  await createTeam(b.user.id, room.id, { name: `SB ${stamp}` });
  if (status !== RoomStatus.WAITING) await updateRoomStatus(admin.user.id, room.id, RoomStatus.REGISTRATION_CLOSED);
  if (status === RoomStatus.AUCTION_READY) await updateRoomStatus(admin.user.id, room.id, RoomStatus.AUCTION_READY);
  return { roomId: room.id, code: room.code, adminId: admin.user.id };
}

async function poolPrices(roomId: string) {
  const pool = await prisma.roomAuctionPlayer.findMany({
    where: { roomId },
    select: { basePriceSnapshot: true, player: { select: { basePrice: true } } },
  });
  return pool.map((p) => ({ snapshot: p.basePriceSnapshot, catalog: p.player.basePrice }));
}

describe('Player starting price chosen at room setup', () => {
  beforeAll(async () => {
    const db = await prisma.$queryRawUnsafe<Array<{ current_database: string }>>('SELECT current_database()');
    expect(db[0].current_database).toBe('fuboauc_test');
  });

  afterAll(async () => {
    for (const r of fx.roomIds) stopLotTimer(r);
    await fx.cleanup();
    await prisma.session.deleteMany({ where: { userId: { in: extraUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
  });

  it('poolStartingPrice: catalog price by default, $0.50M for every player in flat mode', () => {
    expect(poolStartingPrice({ basePrice: 12 })).toBe(12);
    expect(poolStartingPrice({ basePrice: 12 }, StartingPriceMode.CATALOG)).toBe(12);
    expect(poolStartingPrice({ basePrice: 18 }, StartingPriceMode.FLAT)).toBe(0.5);
    expect(poolStartingPrice({ basePrice: 2.5 }, StartingPriceMode.FLAT)).toBe(FLAT_STARTING_PRICE);
  });

  it('the setup form value is validated: default is catalog, unknown values are refused', () => {
    expect(createRoomSchema.parse({ name: 'Abc room' }).startingPriceMode).toBe(StartingPriceMode.CATALOG);
    expect(createRoomSchema.parse({ name: 'Abc room', startingPriceMode: 'FLAT' }).startingPriceMode).toBe(StartingPriceMode.FLAT);
    expect(() => createRoomSchema.parse({ name: 'Abc room', startingPriceMode: 'FREE' })).toThrow();
    expect(updateRoomSettingsSchema.parse({}).startingPriceMode).toBeUndefined();
  });

  it('a room set up without choosing keeps catalog prices for the pool and its lots', async () => {
    const { roomId, code, adminId } = await roomWith(undefined, RoomStatus.AUCTION_READY);
    expect((await getRoomByCode(code, adminId)).settings?.startingPriceMode).toBe(StartingPriceMode.CATALOG);

    await initializeAuctionForRoom(roomId, adminId); // draws the pool and creates every lot
    const prices = await poolPrices(roomId);
    expect(prices.length).toBeGreaterThan(0);
    for (const p of prices) expect(p.snapshot).toBe(p.catalog);
    expect(prices.some((p) => p.catalog > FLAT_STARTING_PRICE)).toBe(true);

    const lots = await prisma.auctionLot.findMany({ where: { roomId }, select: { basePrice: true, currentPrice: true, player: { select: { basePrice: true } } } });
    expect(lots.length).toBe(prices.length);
    for (const l of lots) {
      expect(l.basePrice).toBe(l.player.basePrice);
      expect(l.currentPrice).toBe(l.player.basePrice);
    }
  });

  it('a flat-price room opens every player at $0.50M, in the pool and in every lot', async () => {
    const { roomId, code, adminId } = await roomWith(StartingPriceMode.FLAT, RoomStatus.AUCTION_READY);
    expect((await getRoomByCode(code, adminId)).settings?.startingPriceMode).toBe(StartingPriceMode.FLAT);

    await initializeAuctionForRoom(roomId, adminId);
    const prices = await poolPrices(roomId);
    expect(prices.length).toBeGreaterThan(0);
    for (const p of prices) expect(p.snapshot).toBe(FLAT_STARTING_PRICE);

    const lots = await prisma.auctionLot.findMany({ where: { roomId }, select: { basePrice: true, currentPrice: true } });
    expect(lots.length).toBe(prices.length);
    for (const l of lots) {
      expect(l.basePrice).toBe(FLAT_STARTING_PRICE);
      expect(l.currentPrice).toBe(FLAT_STARTING_PRICE);
    }
  });

  it('changing the setting before the auction reprices a pool that was already drawn, both ways', async () => {
    const { roomId, adminId } = await roomWith(StartingPriceMode.CATALOG);
    await generateRoomAuctionPool(roomId, {}, false, { onlyIfEmpty: true });
    for (const p of await poolPrices(roomId)) expect(p.snapshot).toBe(p.catalog);

    await updateRoomSettings(adminId, roomId, { startingPriceMode: StartingPriceMode.FLAT });
    expect((await prisma.roomSettings.findUniqueOrThrow({ where: { roomId } })).startingPriceMode).toBe(StartingPriceMode.FLAT);
    for (const p of await poolPrices(roomId)) expect(p.snapshot).toBe(FLAT_STARTING_PRICE);

    await updateRoomSettings(adminId, roomId, { startingPriceMode: StartingPriceMode.CATALOG });
    for (const p of await poolPrices(roomId)) expect(p.snapshot).toBe(p.catalog);
  });

  it('a locked pool keeps its prices: the change is refused and nothing moves', async () => {
    const { roomId, adminId } = await roomWith(StartingPriceMode.CATALOG);
    await generateRoomAuctionPool(roomId, {}, false, { onlyIfEmpty: true });
    await prisma.roomSettings.update({ where: { roomId }, data: { isPoolLocked: true } });
    const before = await poolPrices(roomId);

    await expect(updateRoomSettings(adminId, roomId, { startingPriceMode: StartingPriceMode.FLAT })).rejects.toThrow(
      /starting prices can no longer be edited/
    );
    expect((await prisma.roomSettings.findUniqueOrThrow({ where: { roomId } })).startingPriceMode).toBe(StartingPriceMode.CATALOG);
    expect(await poolPrices(roomId)).toEqual(before);
  });
});
