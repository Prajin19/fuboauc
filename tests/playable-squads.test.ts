import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, joinRoomByCode, updateRoomStatus } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import {
  generateRoomAuctionPool,
  catalogShortfallForTeams,
} from '../src/modules/auction/player-randomization.service';
import { initializeAuctionForRoom, getAuctionSnapshot } from '../src/modules/auction/auction-state.service';
import { placeBid } from '../src/modules/auction/bidding.service';
import {
  assignPositions,
  canPlayPosition,
  describeSquadNeeds,
  elevenPerTeamPositions,
  guaranteedPoolPositions,
  MAX_GOALKEEPERS_PER_TEAM,
  positionRuleViolation,
  PositionedPlayer,
  POOL_SPARE_PER_TEAM,
} from '../src/modules/squad/squad-positions';
import { AuctionMode, PlayerPosition, RoomStatus, RoomVisibility } from '@prisma/client';
import { createAuctionFixture } from './setup/auction-fixture';

/**
 * Playable squads: every team must be able to field a legal eleven after the auction.
 * Pure rules first, then pool generation, auction start and bidding on the test DB.
 */

const P = PlayerPosition;
let seq = 0;
const pl = (primary: PlayerPosition, secondary: PlayerPosition | null = null, name?: string) => {
  seq++;
  return { id: `p${seq}`, name: name ?? `${primary}${seq}`, primaryPosition: primary, secondaryPosition: secondary };
};
/** A squad that fields exactly a 4-4-2. */
const fourFourTwo = () => [P.GK, P.LB, P.CB, P.CB, P.RB, P.LMF, P.CMF, P.CMF, P.RMF, P.CF, P.CF].map((x) => pl(x));

describe('squad position rules (pure)', () => {
  it('uses lineup eligibility: goalkeepers only in goal, others at a main or second position', () => {
    expect(canPlayPosition(pl(P.GK), P.GK)).toBe(true);
    expect(canPlayPosition(pl(P.GK), P.CB)).toBe(false);
    expect(canPlayPosition(pl(P.CB, P.LB), P.LB)).toBe(true);
    expect(canPlayPosition(pl(P.CB), P.LB)).toBe(false);
  });

  it('keeps own players first and only adds extras where the squad has a gap', () => {
    const squad = fourFourTwo().filter((p) => p.primaryPosition !== P.LB);
    const lb = pl(P.LB);
    const r = assignPositions([P.GK, P.LB, P.CB, P.CB, P.RB], squad, [lb, pl(P.CB)]);
    expect(r.ownFilled).toBe(4);
    expect(r.filled).toBe(5);
    expect(r.fromExtra).toEqual([P.LB]);
  });

  it('describes what a squad still needs, and whether the auction can still supply it', () => {
    expect(describeSquadNeeds(fourFourTwo(), []).canFieldEleven).toBe(true);

    const noLeftBack = fourFourTwo().filter((p) => p.primaryPosition !== P.LB);
    const withSupply = describeSquadNeeds(noLeftBack, [pl(P.LB)]);
    expect(withSupply.canFieldEleven).toBe(false);
    expect(withSupply.missingPositions).toEqual([P.LB]);
    expect(withSupply.completableFromPool).toBe(true);

    const noSupply = describeSquadNeeds(noLeftBack, [pl(P.CF), pl(P.CMF)]);
    expect(noSupply.canFieldEleven).toBe(false);
    expect(noSupply.completableFromPool).toBe(false);

    // Eleven players but two of them goalkeepers: only one can play, so no legal eleven.
    const twoKeepers = [...fourFourTwo().slice(0, 10), pl(P.GK)];
    expect(twoKeepers).toHaveLength(11);
    expect(describeSquadNeeds(twoKeepers, []).canFieldEleven).toBe(false);
  });

  it(`refuses a goalkeeper beyond ${MAX_GOALKEEPERS_PER_TEAM}`, () => {
    const squads = new Map<string, PositionedPlayer[]>([['A', [pl(P.GK), pl(P.GK)]], ['B', []]]);
    const keeper = pl(P.GK, null, 'Keeper Three');
    expect(positionRuleViolation({ player: keeper, teamId: 'A', squads, available: [keeper], maxSlots: 18 })).toMatch(/2 goalkeepers/);
    expect(positionRuleViolation({ player: keeper, teamId: 'B', squads, available: [keeper], maxSlots: 18 })).toBeNull();
  });

  it('keeps the last free places for the positions a squad is missing', () => {
    // 17 players, a full 4-4-2 except the left-back, one place left (cap 18).
    const squad = [...fourFourTwo().filter((p) => p.primaryPosition !== P.LB), ...[P.CMF, P.CMF, P.CF, P.CF, P.AMF, P.AMF, P.DMF].map((x) => pl(x))];
    expect(squad).toHaveLength(17);
    const leftBack = pl(P.LB, null, 'Left Back');
    const striker = pl(P.CF, null, 'Extra Striker');
    const squads = new Map([['A', squad]]);
    const available = [leftBack, striker];
    expect(positionRuleViolation({ player: striker, teamId: 'A', squads, available, maxSlots: 18 })).toMatch(
      /1 squad place left and still need a left-back/
    );
    expect(positionRuleViolation({ player: leftBack, teamId: 'A', squads, available, maxSlots: 18 })).toBeNull();
    // With two places left the striker is fine: the left-back still fits afterwards.
    expect(positionRuleViolation({ player: striker, teamId: 'A', squads, available, maxSlots: 19 })).toBeNull();
  });

  it("does not let a team take another team's last chance at a core position", () => {
    const covered = [P.GK, P.LB, P.RB, P.CB, P.CB].map((x) => pl(x));
    const needsRightBack = [P.GK, P.LB, P.CB, P.CB].map((x) => pl(x));
    const lastRightBack = pl(P.RB, null, 'Last Right Back');
    const squads = new Map<string, PositionedPlayer[]>([['A', covered], ['B', needsRightBack]]);

    expect(positionRuleViolation({ player: lastRightBack, teamId: 'A', squads, available: [lastRightBack], maxSlots: 18 })).toMatch(
      /one of the last players who can play right-back/
    );
    // The team that needs him may buy him.
    expect(positionRuleViolation({ player: lastRightBack, teamId: 'B', squads, available: [lastRightBack], maxSlots: 18 })).toBeNull();
    // With a second right-back still in the auction, nobody is deprived.
    const another = pl(P.RB);
    expect(positionRuleViolation({ player: lastRightBack, teamId: 'A', squads, available: [lastRightBack, another], maxSlots: 18 })).toBeNull();
    // A team that also lacks that position may compete for it.
    const alsoNeeds = new Map<string, PositionedPlayer[]>([['A', needsRightBack.map((p) => ({ ...p, id: `${p.id}a` }))], ['B', needsRightBack]]);
    expect(positionRuleViolation({ player: lastRightBack, teamId: 'A', squads: alsoNeeds, available: [lastRightBack], maxSlots: 18 })).toBeNull();
  });

  it('guarantees per team: core first, then the rest of a 4-4-2, then depth', () => {
    const slots = guaranteedPoolPositions(2);
    expect(slots).toHaveLength(26);
    expect(slots.slice(0, 10)).toEqual([P.GK, P.LB, P.RB, P.CB, P.CB, P.GK, P.LB, P.RB, P.CB, P.CB]);
    expect(elevenPerTeamPositions(2)).toHaveLength(22);
  });
});

// ---------------------------------------------------------------------------------------------
// Database: pool generation, auction start and bidding (test DB only)
// ---------------------------------------------------------------------------------------------
const roomIds: string[] = [];
const userIds: string[] = [];
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

async function newUser(tag: string) {
  seq++;
  const res = await registerUser({
    email: `ps_${tag}_${seq}_${stamp}@fixture.test`,
    username: `ps${tag}${seq}${stamp}`.slice(0, 20),
    password: 'Password123!',
  });
  userIds.push(res.user.id);
  return res.user.id;
}

/** A room with `teams` teams; the admin is not a team member. */
async function roomWithTeams(teams: number, maxTeams: number) {
  const adminId = await newUser('ad');
  const room = await createRoom(adminId, {
    name: `Playable ${teams}`,
    visibility: RoomVisibility.PRIVATE,
    maxTeams,
    maxMembersPerTeam: 2,
    initialPurse: 100,
    squadSize: 15,
    minPlayers: 11,
    maxPlayers: 18,
    playersPerRound: 7,
    auctionMode: AuctionMode.RUSH,
  } as any);
  roomIds.push(room.id);
  for (let i = 0; i < teams; i++) {
    const uid = await newUser(`c${i}`);
    await joinRoomByCode(uid, room.code);
    await createTeam(uid, room.id, { name: `Team ${i} ${stamp}` });
  }
  return { roomId: room.id, adminId };
}

const fx = createAuctionFixture('ps');

afterAll(async () => {
  await fx.cleanup();
  for (const roomId of roomIds) {
    await prisma.bid.deleteMany({ where: { lot: { roomId } } });
    await prisma.squad.deleteMany({ where: { team: { roomId } } });
    await prisma.playerPurchase.deleteMany({ where: { roomId } });
    await prisma.teamPurseTransaction.deleteMany({ where: { roomId } });
    await prisma.auctionEvent.deleteMany({ where: { roomId } });
    await prisma.auctionLot.deleteMany({ where: { roomId } });
    await prisma.auctionRound.deleteMany({ where: { roomId } });
    await prisma.auction.deleteMany({ where: { roomId } });
    await prisma.roomAuctionPlayer.deleteMany({ where: { roomId } });
    await prisma.teamMember.deleteMany({ where: { team: { roomId } } });
    await prisma.team.deleteMany({ where: { roomId } });
    await prisma.roomMembership.deleteMany({ where: { roomId } });
    await prisma.roomSettings.deleteMany({ where: { roomId } });
    await prisma.room.deleteMany({ where: { id: roomId } });
  }
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

async function poolOf(roomId: string) {
  return prisma.roomAuctionPlayer.findMany({ where: { roomId }, include: { player: true } });
}

describe('pool generation and auction start', () => {
  it('after registration closes, builds the pool for the teams that joined, with an eleven for each', async () => {
    const r = await roomWithTeams(4, 8);
    await updateRoomStatus(r.adminId, r.roomId, RoomStatus.REGISTRATION_CLOSED);
    await generateRoomAuctionPool(r.roomId);
    const pool = await poolOf(r.roomId);
    expect(pool).toHaveLength(4 * (15 + POOL_SPARE_PER_TEAM));
    const elevens = elevenPerTeamPositions(4);
    expect(assignPositions(elevens, pool.map((p) => p.player)).ownFilled).toBe(elevens.length);
    // Rounds hold exactly the configured number of players (the last one may be shorter).
    const perRound = new Map<number, number>();
    for (const p of pool) perRound.set(p.assignedRound, (perRound.get(p.assignedRound) ?? 0) + 1);
    const sizes = Array.from(perRound.entries()).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
    expect(sizes.slice(0, -1).every((n) => n === 7)).toBe(true);
    expect(sizes[sizes.length - 1]).toBeLessThanOrEqual(7);
  }, 60_000);

  it('while registration is open, plans for the room capacity', async () => {
    const r = await roomWithTeams(2, 6);
    await generateRoomAuctionPool(r.roomId);
    expect(await prisma.roomAuctionPlayer.count({ where: { roomId: r.roomId } })).toBe(6 * (15 + POOL_SPARE_PER_TEAM));
  }, 60_000);

  it('tops up an unlocked pool that is too small when the auction starts; a locked pool is used as reviewed', async () => {
    const unlocked = await roomWithTeams(4, 8);
    await generateRoomAuctionPool(unlocked.roomId, { totalRounds: 2 } as any); // 12 players: far too few
    await updateRoomStatus(unlocked.adminId, unlocked.roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(unlocked.adminId, unlocked.roomId, RoomStatus.AUCTION_READY);
    await initializeAuctionForRoom(unlocked.roomId, unlocked.adminId);
    const pool = await poolOf(unlocked.roomId);
    expect(pool.length).toBeGreaterThanOrEqual(4 * (15 + POOL_SPARE_PER_TEAM));
    const elevens = elevenPerTeamPositions(4);
    expect(assignPositions(elevens, pool.map((p) => p.player)).ownFilled).toBe(elevens.length);
    expect(await prisma.auctionLot.count({ where: { roomId: unlocked.roomId } })).toBe(pool.length);

    const locked = await roomWithTeams(2, 4);
    await generateRoomAuctionPool(locked.roomId, { totalRounds: 2 } as any);
    const reviewed = await prisma.roomAuctionPlayer.count({ where: { roomId: locked.roomId } });
    await prisma.roomSettings.update({ where: { roomId: locked.roomId }, data: { isPoolLocked: true } });
    await updateRoomStatus(locked.adminId, locked.roomId, RoomStatus.REGISTRATION_CLOSED);
    await updateRoomStatus(locked.adminId, locked.roomId, RoomStatus.AUCTION_READY);
    await initializeAuctionForRoom(locked.roomId, locked.adminId);
    expect(await prisma.roomAuctionPlayer.count({ where: { roomId: locked.roomId } })).toBe(reviewed);
  }, 120_000);

  it('refuses to start when the catalog cannot give every team an eleven', async () => {
    let n = 2;
    while ((await catalogShortfallForTeams(prisma, n)).length === 0 && n < 60) n++;
    const short = await catalogShortfallForTeams(prisma, n);
    expect(short.length).toBeGreaterThan(0);

    // Build the room directly (only the start check is under test).
    const adminId = await newUser('cap');
    const room = await createRoom(adminId, { name: 'Too many teams', visibility: RoomVisibility.PRIVATE, maxTeams: 20 } as any);
    roomIds.push(room.id);
    for (let i = 0; i < n; i++) {
      const u = await prisma.user.create({ data: { email: `ps_cap_${i}_${stamp}@fixture.test`, username: `pscap${i}${stamp}`.slice(0, 20), passwordHash: 'x' } });
      userIds.push(u.id);
      await prisma.team.create({ data: { roomId: room.id, name: `Cap ${i} ${stamp}`, captainId: u.id, purse: 100 } });
    }
    await generateRoomAuctionPool(room.id, { totalRounds: 1 } as any);
    await prisma.room.update({ where: { id: room.id }, data: { status: RoomStatus.AUCTION_READY } });
    await expect(initializeAuctionForRoom(room.id, adminId)).rejects.toThrow(/not enough players who can play/);
    expect(await prisma.auction.count({ where: { roomId: room.id } })).toBe(0);
  }, 120_000);
});

describe('bidding enforces the squad rules and the auction screen shows each team\'s needs', () => {
  let arena: Awaited<ReturnType<typeof fx.setupArena>>;

  beforeAll(async () => {
    arena = await fx.setupArena();
  }, 60_000);

  it('the snapshot lists what each squad still needs', async () => {
    const snap = await getAuctionSnapshot(arena.roomId);
    for (const t of snap!.teams) {
      expect(t.squadNeeds).toBeDefined();
      expect(t.squadNeeds!.canFieldEleven).toBe(false);
      expect(t.squadNeeds!.missingPositions).toHaveLength(11);
    }
  });

  it('refuses a third goalkeeper through the real bid path; the other team may still bid', async () => {
    const lot = await fx.currentLot(arena.roomId);
    const poolIds = new Set((await prisma.roomAuctionPlayer.findMany({ where: { roomId: arena.roomId } })).map((p) => p.playerId));
    const keepers = await prisma.player.findMany({ where: { primaryPosition: P.GK, id: { notIn: Array.from(poolIds) } }, take: 3 });
    // Team A already holds two goalkeepers; the current lot becomes a third.
    await prisma.squad.createMany({
      data: keepers.slice(0, 2).map((k) => ({ teamId: arena.bidderA.teamId, playerId: k.id, purchasePrice: 1, acquiredVia: 'AUCTION' as const })),
    });
    await prisma.auctionLot.update({ where: { id: lot.id }, data: { playerId: keepers[2].id } });

    await expect(
      placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderA.teamId, userId: arena.bidderA.userId, amount: lot.basePrice })
    ).rejects.toMatchObject({ name: 'BiddingValidationError', message: expect.stringMatching(/2 goalkeepers/) });

    const ok = await placeBid({ roomId: arena.roomId, lotId: lot.id, teamId: arena.bidderB.teamId, userId: arena.bidderB.userId, amount: lot.basePrice });
    expect(ok.success).toBe(true);

    const snap = await getAuctionSnapshot(arena.roomId);
    const a = snap!.teams.find((t) => t.teamId === arena.bidderA.teamId)!;
    expect(a.squadNeeds!.missingPositions).not.toContain(P.GK);
  });
});
