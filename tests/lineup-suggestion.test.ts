import { describe, it, expect, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { generateLineupSuggestion } from '../src/modules/lineup/lineup-suggestion.service';
import { validateLineup } from '../src/modules/lineup/lineup-validation.service';
import { bestAssignment } from '../src/modules/squad/squad-positions';
import { POST as suggestRoute } from '../src/app/api/rooms/[code]/teams/[teamId]/lineup/suggest/route';
import { Formation, PlayerPosition } from '@prisma/client';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * The "suggest best eleven" helper: an exact search (most slots filled, then strongest),
 * the formations a squad can play, and who may ask for a team's suggestion. Test DB only.
 */
const P = PlayerPosition;
let seq = 0;
const pl = (primary: PlayerPosition, secondary: PlayerPosition | null, rating: number) => ({
  id: `s${++seq}`,
  primaryPosition: primary,
  secondaryPosition: secondary,
  rating,
});

describe('exact best eleven (pure)', () => {
  it('does not waste a two-position player on the first slot that fits him', () => {
    // Left-back first, then two centre-backs. The best centre-back can also play left-back;
    // a slot-by-slot pick puts him at left-back and leaves a centre-back slot empty.
    const centreBackLeftBack = pl(P.CB, P.LB, 95);
    const midfielderLeftBack = pl(P.CM, P.LB, 85);
    const centreBack = pl(P.CB, null, 80);
    const r = bestAssignment([P.LB, P.CB, P.CB], [centreBackLeftBack, midfielderLeftBack, centreBack]);
    expect(r.filled).toBe(3);
    expect(r.slotPlayer).toEqual([1, 0, 2]); // midfielder at left-back, both centre-backs in the middle
  });

  it('fills as many slots as possible before preferring stronger players', () => {
    // A 99-rated player who fits both slots versus two 60-rated specialists: fill both.
    const star = pl(P.CB, P.LB, 99);
    const leftBack = pl(P.LB, null, 60);
    const r = bestAssignment([P.LB, P.CB], [star, leftBack]);
    expect(r.filled).toBe(2);
    expect(r.slotPlayer).toEqual([1, 0]);
  });

  it('picks the strongest players among complete elevens and leaves a slot empty only when no one fits', () => {
    const r = bestAssignment([P.GK, P.ST], [pl(P.GK, null, 70), pl(P.GK, null, 88), pl(P.CM, null, 90)]);
    expect(r.slotPlayer).toEqual([1, -1]);
    expect(r.filled).toBe(1);
    expect(r.totalRating).toBe(88);
  });
});

// ---------------------------------------------------------------------------------------------
const fx = createAuctionFixture('sg');
afterAll(async () => {
  await fx.cleanup();
});

/**
 * Catalog players by position, not used yet in this test. A given second position must
 * match exactly; otherwise the player may have none or any second position outside
 * `forbidden` (so nobody quietly covers a position the test relies on being scarce).
 */
async function pick(specs: Array<[PlayerPosition, PlayerPosition | null]>, taken: Set<string>, forbidden: PlayerPosition[]) {
  const out = [];
  for (const [primary, secondary] of specs) {
    const p = await prisma.player.findFirstOrThrow({
      where: {
        primaryPosition: primary,
        id: { notIn: Array.from(taken) },
        ...(secondary
          ? { secondaryPosition: secondary }
          : { OR: [{ secondaryPosition: null }, { secondaryPosition: { notIn: forbidden } }] }),
      },
      orderBy: [{ overallRating: 'desc' }, { id: 'asc' }],
    });
    taken.add(p.id);
    out.push(p);
  }
  return out;
}

async function setSquad(teamId: string, players: Array<{ id: string }>) {
  await prisma.squad.deleteMany({ where: { teamId } });
  await prisma.squad.createMany({ data: players.map((p) => ({ teamId, playerId: p.id, purchasePrice: 1, acquiredVia: 'AUCTION' as const })) });
}

describe('suggestions for real squads', () => {
  it('completes a 4-3-3 that a slot-by-slot pick could not, and the lineup validates', async () => {
    const arena = await fx.setupArena({ start: false });
    const taken = new Set<string>();
    // No natural left-back: a centre-back/left-back (rated higher) and a midfielder/left-back.
    const squad = await pick(
      [
        [P.GK, null], [P.CB, P.LB], [P.CM, P.LB], [P.CB, null], [P.RB, null], [P.CDM, null],
        [P.CM, null], [P.CM, null], [P.LW, null], [P.ST, null], [P.RW, null],
      ],
      taken,
      [P.LB, P.CB]
    );
    expect(squad[1].overallRating).toBeGreaterThan(squad[2].overallRating);
    await setSquad(arena.bidderA.teamId, squad);

    const s = await generateLineupSuggestion(arena.bidderA.teamId, Formation.F_433);
    expect(s.isComplete).toBe(true);
    expect(s.assignments).toHaveLength(11);
    expect(s.unfilledSlots).toEqual([]);
    expect(s.assignments.find((a) => a.slotId === 'lb')!.playerId).toBe(squad[2].id);
    expect((await validateLineup(arena.bidderA.teamId, Formation.F_433, s.assignments)).isValid).toBe(true);
    expect(s.playableFormations).toContain(Formation.F_433);
  }, 60_000);

  it('says which formations the squad can play when the chosen one is impossible', async () => {
    const arena = await fx.setupArena({ start: false });
    const taken = new Set<string>();
    // Exactly a 3-4-1-2: no defensive midfielder or wingers, so no 4-3-3.
    const squad = await pick(
      [[P.GK, null], [P.CB, null], [P.CB, null], [P.CB, null], [P.LB, null], [P.CM, null], [P.CM, null], [P.RB, null], [P.CAM, null], [P.ST, null], [P.ST, null]],
      taken,
      [P.CDM, P.LW, P.RW]
    );
    await setSquad(arena.bidderA.teamId, squad);

    const s = await generateLineupSuggestion(arena.bidderA.teamId, Formation.F_433);
    expect(s.isComplete).toBe(false);
    expect(s.filledCount).toBeLessThan(11);
    expect(s.playableFormations).toContain(Formation.F_3412);
    expect(s.playableFormations).not.toContain(Formation.F_433);

    const switched = await generateLineupSuggestion(arena.bidderA.teamId, s.playableFormations[0]);
    expect(switched.isComplete).toBe(true);
    expect((await validateLineup(arena.bidderA.teamId, s.playableFormations[0], switched.assignments)).isValid).toBe(true);
  }, 60_000);

  it('only members of the team can ask for its suggestion, and the answer carries no ratings', async () => {
    const arena = await fx.setupArena({ start: false });
    const code = (await prisma.room.findUniqueOrThrow({ where: { id: arena.roomId } })).code;
    const call = (token: string, teamId: string) =>
      suggestRoute(
        new NextRequest(`http://localhost/api/rooms/${code}/teams/${teamId}/lineup/suggest`, {
          method: 'POST',
          headers: { cookie: `arena_token=${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ formation: Formation.F_442 }),
        }),
        { params: { code, teamId } }
      );

    const other = await call(arena.bidderA.token, arena.bidderB.teamId);
    expect(other.status).toBe(403);

    const own = await call(arena.bidderA.token, arena.bidderA.teamId);
    expect(own.status).toBe(200);
    const text = await own.text();
    expect(JSON.parse(text).suggestion.formation).toBe(Formation.F_442);
    expect(text).not.toMatch(/rating/i);
  }, 60_000);
});
