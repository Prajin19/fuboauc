import { describe, it, expect, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { generateLineupSuggestion } from '../src/modules/lineup/lineup-suggestion.service';
import { validateLineup } from '../src/modules/lineup/lineup-validation.service';
import { bestAssignment } from '../src/modules/squad/squad-positions';
import { POST as suggestRoute } from '../src/app/api/rooms/[code]/teams/[teamId]/lineup/suggest/route';
import { Formation, PlayerPosition, Prisma } from '@prisma/client';
import { getFormationConfig } from '../src/modules/lineup/formation.service';
import { CANNOT_PLAY_RATING, positionRating } from '../src/modules/players/positions';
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
    const midfielderLeftBack = pl(P.CMF, P.LB, 85);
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
    const r = bestAssignment([P.GK, P.CF], [pl(P.GK, null, 70), pl(P.GK, null, 88), pl(P.CMF, null, 90)]);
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

/** The strongest catalog players with these Best Fits (and `where`), not used yet in this test. */
async function pick(positions: PlayerPosition[], taken: Set<string>, where: Prisma.PlayerWhereInput = {}) {
  const out = [];
  for (const primary of positions) {
    const p = await prisma.player.findFirstOrThrow({
      where: { ...where, primaryPosition: primary, id: { notIn: Array.from(taken) } },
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

const NATURAL_433 = [P.GK, P.LB, P.CB, P.CB, P.RB, P.DMF, P.CMF, P.CMF, P.LWF, P.CF, P.RWF];

describe('suggestions for real squads', () => {
  it('puts every player of a natural 4-3-3 at his Best Fit, and the lineup validates', async () => {
    const arena = await fx.setupArena({ start: false });
    const squad = await pick(NATURAL_433, new Set());
    await setSquad(arena.bidderA.teamId, squad);

    const s = await generateLineupSuggestion(arena.bidderA.teamId, Formation.F_433);
    expect(s.isComplete).toBe(true);
    expect(s.unfilledSlots).toEqual([]);
    const slots = getFormationConfig(Formation.F_433).slots;
    for (const a of s.assignments) {
      const player = squad.find((p) => p.id === a.playerId)!;
      const slot = slots.find((sl) => sl.slotId === a.slotId)!;
      expect(positionRating(player, slot.assignedPosition)).toBe(player.overallRating);
    }
    const v = await validateLineup(arena.bidderA.teamId, Formation.F_433, s.assignments);
    expect(v.isValid).toBe(true);
    // Team ratings for the engine: each player's rating at his place, here his overall.
    const avgOverall = Math.round(squad.reduce((sum, p) => sum + p.overallRating, 0) / 11);
    expect(v.stats.averageRating).toBe(avgOverall);
    expect(s.playableFormations).toEqual(expect.arrayContaining([Formation.F_433, Formation.F_442, Formation.F_352, Formation.F_4231]));
  }, 60_000);

  it('plays someone out of position at his lower rating when the squad lacks a position', async () => {
    const arena = await fx.setupArena({ start: false });
    // No left-back: a third centre-back instead.
    const squad = await pick([P.GK, P.CB, P.CB, P.CB, P.RB, P.DMF, P.CMF, P.CMF, P.LWF, P.CF, P.RWF], new Set(), {
      OR: [{ secondaryPosition: null }, { secondaryPosition: { not: P.LB } }],
    });
    await setSquad(arena.bidderA.teamId, squad);

    const s = await generateLineupSuggestion(arena.bidderA.teamId, Formation.F_433);
    expect(s.isComplete).toBe(true);
    const atLeftBack = squad.find((p) => p.id === s.assignments.find((a) => a.slotId === 'lb')!.playerId)!;
    expect(atLeftBack.primaryPosition).not.toBe(P.LB);
    expect(positionRating(atLeftBack, P.LB)).toBeLessThan(atLeftBack.overallRating);
    expect(positionRating(atLeftBack, P.LB)).toBeGreaterThan(CANNOT_PLAY_RATING);
    // The goalkeeper stays in goal: nobody else can play there.
    expect(squad.find((p) => p.id === s.assignments.find((a) => a.slotId === 'gk')!.playerId)!.primaryPosition).toBe(P.GK);

    const v = await validateLineup(arena.bidderA.teamId, Formation.F_433, s.assignments);
    expect(v.isValid).toBe(true);
    const avgOverall = squad.reduce((sum, p) => sum + p.overallRating, 0) / 11;
    expect(v.stats.averageRating).toBeLessThan(avgOverall);
  }, 60_000);

  it('leaves the goalkeeper place empty when nobody in the squad can keep goal', async () => {
    const arena = await fx.setupArena({ start: false });
    const squad = await pick([P.CB, P.LB, P.CB, P.CB, P.RB, P.DMF, P.CMF, P.CMF, P.LWF, P.CF, P.RWF], new Set(), {
      ratingGK: CANNOT_PLAY_RATING,
    });
    await setSquad(arena.bidderA.teamId, squad);

    const s = await generateLineupSuggestion(arena.bidderA.teamId, Formation.F_433);
    expect(s.isComplete).toBe(false);
    expect(s.unfilledSlots).toEqual(['gk']);
    expect(s.playableFormations).toEqual([]);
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
