import { describe, it, expect } from 'vitest';
import { PlayerPosition } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { getPlayers } from '../src/modules/players/service';
import { GROUP_TO_POSITIONS, PositionGroup } from '../src/modules/players/types';

/**
 * The catalogue's search and position filters apply together: a search inside a position group
 * (or a single position) lists only players that match both. Reads the catalogue, writes nothing.
 */
describe('Player catalogue filters', () => {
  const matchesSearch = (p: { name: string; nationality: string | null; bio: string | null }, text: string) =>
    [p.name, p.nationality, p.bio].some((v) => (v ?? '').toLowerCase().includes(text.toLowerCase()));
  const inGroup = (p: { primaryPosition: PlayerPosition; secondaryPosition: PlayerPosition | null }, positions: PlayerPosition[]) =>
    positions.includes(p.primaryPosition) || (p.secondaryPosition !== null && positions.includes(p.secondaryPosition));

  it('a search inside a position group or position lists only players matching both', async () => {
    const player = await prisma.player.findFirstOrThrow({
      where: { primaryPosition: PlayerPosition.CF, secondaryPosition: { not: PlayerPosition.GK } },
      orderBy: { id: 'asc' },
    });
    const search = player.name;

    // The player's own group: found, and every result matches the search and the group.
    const own = await getPlayers({ search, positionGroup: 'ATTACKER', limit: 100 });
    expect(own.players.map((p) => p.id)).toContain(player.id);
    for (const p of own.players) {
      expect(matchesSearch(p, search)).toBe(true);
      expect(inGroup(p, GROUP_TO_POSITIONS.ATTACKER)).toBe(true);
    }

    // A group the player is not in: not the whole group, only players matching the search too.
    const other: PositionGroup = 'GOALKEEPER';
    const wholeGroup = await getPlayers({ positionGroup: other, limit: 100 });
    const searched = await getPlayers({ search, positionGroup: other, limit: 100 });
    expect(wholeGroup.total).toBeGreaterThan(0);
    expect(searched.total).toBeLessThan(wholeGroup.total);
    expect(searched.players.map((p) => p.id)).not.toContain(player.id);
    for (const p of searched.players) {
      expect(matchesSearch(p, search)).toBe(true);
      expect(inGroup(p, GROUP_TO_POSITIONS[other])).toBe(true);
    }

    // A single position works the same way.
    const byPosition = await getPlayers({ search, position: PlayerPosition.GK, limit: 100 });
    expect(byPosition.players.map((p) => p.id)).not.toContain(player.id);
    for (const p of byPosition.players) expect(matchesSearch(p, search)).toBe(true);
    expect((await getPlayers({ search, position: PlayerPosition.CF, limit: 100 })).players.map((p) => p.id)).toContain(player.id);
  });
});
