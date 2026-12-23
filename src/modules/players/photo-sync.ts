import { prisma } from '@/lib/prisma';
import { PLAYER_PHOTOS } from './data/player-photos';

/**
 * Brings Player.photoUrl in line with the photo list (data/player-photos.ts by default): every
 * listed player whose photo is missing or different gets the listed one. Players that are not
 * listed, or not in the database, are left alone, and no other column is written. Returns how
 * many players were updated; running it again right away updates none.
 */
export async function syncPlayerPhotos(photos: Record<string, string> = PLAYER_PHOTOS): Promise<number> {
  const players = await prisma.player.findMany({
    where: { id: { in: Object.keys(photos) } },
    select: { id: true, photoUrl: true },
  });
  const stale = players.filter((p) => p.photoUrl !== photos[p.id]);
  for (const p of stale) {
    await prisma.player.update({ where: { id: p.id }, data: { photoUrl: photos[p.id] } });
  }
  return stale.length;
}
