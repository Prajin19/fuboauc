import { describe, it, expect } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { loadPlayerCatalog, seedPlayersDatabase } from '../src/modules/players/service';
import { PLAYER_PHOTOS } from '../src/modules/players/data/player-photos';

// The ids the seed gives the CSV catalog's players.
const catalogIds = loadPlayerCatalog().map((p) => p.id!);

describe('Player photos', () => {
  it('lists catalog players only, each with a Wikimedia Commons https link', () => {
    expect(Object.keys(PLAYER_PHOTOS).filter((id) => !catalogIds.includes(id))).toEqual([]);
    const commons = /^https:\/\/(thumb|upload)\.wikimedia\.org\/wikipedia\/commons\//;
    expect(Object.values(PLAYER_PHOTOS).filter((url) => !commons.test(url))).toEqual([]);
  });

  it('seeding stores the listed photos and leaves the other players without one', async () => {
    await seedPlayersDatabase();
    const players = await prisma.player.findMany({
      where: { id: { in: catalogIds } },
      select: { id: true, photoUrl: true },
    });
    expect(players).toHaveLength(catalogIds.length);
    const wrong = players.filter((p) => p.photoUrl !== (PLAYER_PHOTOS[p.id] ?? null)).map((p) => p.id);
    expect(wrong).toEqual([]);
  });
});
