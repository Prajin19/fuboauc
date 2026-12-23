import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { syncPlayerPhotos } from '../src/modules/players/photo-sync';
import { PLAYER_PHOTOS } from '../src/modules/players/data/player-photos';

/**
 * The production server copies the photo list into the database on every start: missing or
 * outdated photos are set, nothing else changes, and a second run writes nothing. Uses two real
 * players and puts their photos back afterwards.
 */
describe('Player photo sync', () => {
  let originals: Array<{ id: string; photoUrl: string | null }> = [];
  let missingId: string;
  let outdatedId: string;
  let unlistedId: string;

  beforeAll(async () => {
    const listed = await prisma.player.findMany({
      where: { id: { in: Object.keys(PLAYER_PHOTOS) } },
      select: { id: true, photoUrl: true },
      orderBy: { id: 'asc' },
      take: 3,
    });
    expect(listed.length).toBe(3);
    originals = listed;
    [missingId, outdatedId, unlistedId] = listed.map((p) => p.id);
    await prisma.player.update({ where: { id: missingId }, data: { photoUrl: null } });
    await prisma.player.update({ where: { id: outdatedId }, data: { photoUrl: 'https://example.com/old.jpg' } });
    await prisma.player.update({ where: { id: unlistedId }, data: { photoUrl: null } });
  });

  afterAll(async () => {
    for (const p of originals) {
      await prisma.player.update({ where: { id: p.id }, data: { photoUrl: p.photoUrl } });
    }
  });

  it('sets missing and outdated photos, leaves unlisted players alone, then writes nothing', async () => {
    const photos = {
      [missingId]: PLAYER_PHOTOS[missingId],
      [outdatedId]: PLAYER_PHOTOS[outdatedId],
      player_not_in_this_database: 'https://example.com/nobody.jpg',
    };

    expect(await syncPlayerPhotos(photos)).toBe(2);

    const after = new Map(
      (await prisma.player.findMany({
        where: { id: { in: [missingId, outdatedId, unlistedId] } },
        select: { id: true, photoUrl: true },
      })).map((p) => [p.id, p.photoUrl])
    );
    expect(after.get(missingId)).toBe(PLAYER_PHOTOS[missingId]);
    expect(after.get(outdatedId)).toBe(PLAYER_PHOTOS[outdatedId]);
    expect(after.get(unlistedId)).toBeNull();

    expect(await syncPlayerPhotos(photos)).toBe(0);
  });
});
