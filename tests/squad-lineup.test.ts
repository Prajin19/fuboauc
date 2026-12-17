import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { createRoom, joinRoomByCode } from '../src/modules/rooms/service';
import { createTeam } from '../src/modules/teams/service';
import { getTeamSquad } from '../src/modules/squad/squad.service';
import { validateSquadComposition } from '../src/modules/squad/squad-validation.service';
import {
  getAllFormations,
  getFormationConfig,
  isSlotCompatible,
} from '../src/modules/lineup/formation.service';
import { validateLineup } from '../src/modules/lineup/lineup-validation.service';
import { generateLineupSuggestion } from '../src/modules/lineup/lineup-suggestion.service';
import {
  getOrCreateTeamLineup,
  saveLineupDraft,
  submitFinalLineup,
  lockTeamLineup,
  LineupError,
} from '../src/modules/lineup/lineup.service';
import {
  Formation,
  LineupStatus,
  PlayerPosition,
  RoomVisibility,
} from '@prisma/client';

describe('Phase 5 — Squad Management and Final Playing XI Pitch Builder Tests', () => {
  let adminUserId: string;
  let captainUserId: string;
  let memberUserId: string;
  let nonMemberUserId: string;
  let roomId: string;
  let roomCode: string;
  let teamId: string;
  let squadPlayerIds: string[] = [];

  beforeAll(async () => {
    // 1. Create Users
    const admin = await registerUser({
      email: `pitch_admin_${Date.now()}@arena.com`,
      username: `padmin_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    adminUserId = admin.user.id;

    const captain = await registerUser({
      email: `captain_${Date.now()}@arena.com`,
      username: `capt_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    captainUserId = captain.user.id;

    const member = await registerUser({
      email: `member_${Date.now()}@arena.com`,
      username: `mem_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    memberUserId = member.user.id;

    const nonMember = await registerUser({
      email: `outsider_${Date.now()}@arena.com`,
      username: `out_${Date.now().toString().slice(-5)}`,
      password: 'Password123!',
    });
    nonMemberUserId = nonMember.user.id;

    // 2. Create Room
    const room = await createRoom(adminUserId, {
      name: 'Tactical Arena Room',
      visibility: RoomVisibility.PUBLIC,
      squadSize: 15,
      minPlayers: 11,
    });
    roomId = room.id;
    roomCode = room.code;

    await joinRoomByCode(captainUserId, roomCode);
    await joinRoomByCode(memberUserId, roomCode);

    // 3. Create Team
    const team = await createTeam(captainUserId, roomId, {
      name: 'Galacticos FC',
    });
    teamId = team.id;

    // Add member to team
    await prisma.teamMember.create({
      data: {
        teamId,
        userId: memberUserId,
        role: 'MEMBER',
      },
    });

    // 4. Seed a balanced 15-player squad directly for this team:
    // 2 GKs, 4 DEFs (2 CB, 1 LB, 1 RB), 5 MIDs (2 CDM, 2 CM, 1 CAM), 4 ATTs (1 LW, 1 RW, 2 ST)
    const gks = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.GK }, take: 2 });
    const cbs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CB }, take: 2 });
    const lbs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.LB }, take: 1 });
    const rbs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.RB }, take: 1 });
    const cdms = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.DMF }, take: 2 });
    const cms = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CMF }, take: 2 });
    const cams = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.AMF }, take: 1 });
    const lws = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.LWF }, take: 1 });
    const rws = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.RWF }, take: 1 });
    const sts = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CF }, take: 2 });

    const playersToAssign = [
      ...gks,
      ...cbs,
      ...lbs,
      ...rbs,
      ...cdms,
      ...cms,
      ...cams,
      ...lws,
      ...rws,
      ...sts,
    ];
    squadPlayerIds = playersToAssign.map((p) => p.id);

    for (const p of playersToAssign) {
      await prisma.squad.create({
        data: {
          teamId,
          playerId: p.id,
          purchasePrice: p.basePrice || 5.0,
          acquiredVia: 'AUCTION',
        },
      });
    }
  });

  afterAll(async () => {
    if (teamId) {
      await prisma.finalLineupPlayer.deleteMany({ where: { lineup: { teamId } } });
      await prisma.finalLineup.deleteMany({ where: { teamId } });
      await prisma.squad.deleteMany({ where: { teamId } });
      await prisma.teamMember.deleteMany({ where: { teamId } });
      await prisma.team.deleteMany({ where: { id: teamId } });
      await prisma.roomMembership.deleteMany({ where: { roomId } });
      await prisma.roomSettings.deleteMany({ where: { roomId } });
      await prisma.room.deleteMany({ where: { id: roomId } });
    }
  });

  it('1. should retrieve complete squad grouped by position with statistics', async () => {
    const squad = await getTeamSquad(teamId, captainUserId);

    expect(squad).toBeDefined();
    expect(squad.teamId).toBe(teamId);
    expect(squad.isCaptain).toBe(true);
    expect(squad.canEdit).toBe(true);
    expect(squad.stats.totalPlayers).toBe(squadPlayerIds.length);
    expect(squad.stats.goalkeepersCount).toBe(2);
    expect(squad.stats.defendersCount).toBe(4);
    expect(squad.stats.midfieldersCount).toBe(5);
    expect(squad.stats.attackersCount).toBe(4);
    expect(squad.stats.totalExpenditure).toBeGreaterThan(0);
    expect(squad.playersByGroup.GOALKEEPER.length).toBe(2);
  });

  it('2. should validate squad composition and confirm viability for starting eleven', async () => {
    const validation = await validateSquadComposition(teamId);

    expect(validation.isValid).toBe(true);
    expect(validation.errors.length).toBe(0);
    expect(validation.canProduceValidEleven).toBe(true);
  });

  it('3. should verify the 4 formations (4-3-3, 4-4-2, 3-5-2, 4-2-3-1) with 11 valid coordinates', () => {
    const allFormations = getAllFormations();
    expect(allFormations.map((f) => f.code)).toEqual(['4-3-3', '4-4-2', '3-5-2', '4-2-3-1']);

    for (const form of allFormations) {
      expect(form.slots.length).toBe(11);

      // Exactly 1 GK slot
      const gkSlots = form.slots.filter((s) => s.isGoalkeeper);
      expect(gkSlots.length).toBe(1);
      expect(gkSlots[0].assignedPosition).toBe(PlayerPosition.GK);

      // Coordinates within 0 to 100 percentage
      for (const slot of form.slots) {
        expect(slot.pitchCoordinateX).toBeGreaterThanOrEqual(0);
        expect(slot.pitchCoordinateX).toBeLessThanOrEqual(100);
        expect(slot.pitchCoordinateY).toBeGreaterThanOrEqual(0);
        expect(slot.pitchCoordinateY).toBeLessThanOrEqual(100);
      }
    }
  });

  it('4. should test position compatibility and secondary position eligibility', async () => {
    const formation433 = getFormationConfig(Formation.F_433);
    const gkSlot = formation433.slots.find((s) => s.isGoalkeeper)!;
    const cbSlot = formation433.slots.find((s) => s.slotId === 'cb1')!;
    const stSlot = formation433.slots.find((s) => s.slotId === 'st')!;

    // GK compatibility
    expect(isSlotCompatible(gkSlot, { primaryPosition: PlayerPosition.GK })).toBe(true);
    expect(isSlotCompatible(gkSlot, { primaryPosition: PlayerPosition.CB })).toBe(false);

    // Outfield CB compatibility
    expect(isSlotCompatible(cbSlot, { primaryPosition: PlayerPosition.CB })).toBe(true);
    expect(isSlotCompatible(cbSlot, { primaryPosition: PlayerPosition.CF })).toBe(false);
    expect(isSlotCompatible(cbSlot, { primaryPosition: PlayerPosition.GK })).toBe(false);

    // Secondary position eligibility: RB with secondary CB
    expect(
      isSlotCompatible(cbSlot, {
        primaryPosition: PlayerPosition.RB,
        secondaryPosition: PlayerPosition.CB,
      })
    ).toBe(true);
  });

  it('5. should auto-suggest an optimal starting eleven for any formation', async () => {
    const suggestion = await generateLineupSuggestion(teamId, Formation.F_433);

    expect(suggestion.formation).toBe(Formation.F_433);
    expect(suggestion.assignments.length).toBe(11);
    expect(suggestion.unfilledSlots.length).toBe(0);

    // Verify GK slot assigned to a GK
    const gkAssignment = suggestion.assignments.find((a) => a.slotId === 'gk');
    expect(gkAssignment).toBeDefined();

    const gkPlayer = await prisma.player.findUnique({ where: { id: gkAssignment!.playerId } });
    expect(gkPlayer?.primaryPosition).toBe(PlayerPosition.GK);
  });

  it('6. should reject lineup with less than 11 players', async () => {
    const partialAssignments = [
      { slotId: 'gk', playerId: squadPlayerIds[0] },
      { slotId: 'cb1', playerId: squadPlayerIds[2] },
    ];

    const validation = await validateLineup(teamId, Formation.F_433, partialAssignments);
    expect(validation.isValid).toBe(false);
    expect(validation.errors).toContain(
      'A starting lineup must contain exactly 11 players (currently 2 selected).'
    );
  });

  it('7. should reject lineup missing a goalkeeper', async () => {
    const config = getFormationConfig(Formation.F_433);
    // Fill all slots except GK with outfielders
    const outfieldPlayers = squadPlayerIds.slice(2, 13);
    const assignments = config.slots.map((s, idx) => ({
      slotId: s.slotId,
      playerId: outfieldPlayers[idx],
    }));

    const validation = await validateLineup(teamId, Formation.F_433, assignments);
    expect(validation.isValid).toBe(false);
    expect(validation.errors.some((e) => e.includes('Goalkeeper'))).toBe(true);
  });

  it('8. should reject duplicate player selections in the final eleven', async () => {
    const config = getFormationConfig(Formation.F_433);
    const assignments = config.slots.map((s) => ({
      slotId: s.slotId,
      playerId: squadPlayerIds[0], // same player in all slots
    }));

    const validation = await validateLineup(teamId, Formation.F_433, assignments);
    expect(validation.isValid).toBe(false);
    expect(validation.errors).toContain(
      'A player cannot be selected in multiple positions in the starting eleven.'
    );
  });

  it('9. should save lineup drafts and calculate tactical ratings', async () => {
    const suggestion = await generateLineupSuggestion(teamId, Formation.F_433);

    const savedLineup = await saveLineupDraft({
      userId: memberUserId, // team member can save draft
      teamId,
      formation: Formation.F_433,
      assignments: suggestion.assignments,
    });

    expect(savedLineup).toBeDefined();
    expect(savedLineup.status).toBe(LineupStatus.DRAFT);
    expect(savedLineup.isValid).toBe(true);
    expect(savedLineup.startingXI.length).toBe(11);
    expect(savedLineup.bench.length).toBe(squadPlayerIds.length - 11);

    // H7: the response carries positional selection counts only (4-3-3 => 1 GK, 4 DEF, 3 MID, 3 ATT)…
    expect(savedLineup.stats).toEqual({
      averageRating: 11,
      goalkeeperRating: 1,
      defensiveRating: 4,
      midfieldRating: 3,
      attackingRating: 3,
    });

    // …while the rating-derived tactical strength is still calculated and stored for simulation.
    const stored = await prisma.finalLineup.findUniqueOrThrow({ where: { id: savedLineup.id } });
    expect(stored.averageRating).toBeGreaterThan(60);
    expect(stored.defensiveRating).toBeGreaterThan(0);
    expect(stored.midfieldRating).toBeGreaterThan(0);
    expect(stored.attackingRating).toBeGreaterThan(0);
  });

  it('10. should reject edits from non-team members', async () => {
    await expect(
      saveLineupDraft({
        userId: nonMemberUserId,
        teamId,
        formation: Formation.F_433,
        assignments: [],
      })
    ).rejects.toThrow('Unauthorized: You are not a member of this team.');
  });

  it('11. should reject submission if caller is not the team captain', async () => {
    const suggestion = await generateLineupSuggestion(teamId, Formation.F_433);

    await expect(
      submitFinalLineup({
        userId: memberUserId, // member, not captain
        teamId,
        formation: Formation.F_433,
        assignments: suggestion.assignments,
      })
    ).rejects.toThrow('Only the team captain can submit the final playing eleven.');
  });

  it('12. should allow captain to submit a valid final starting eleven', async () => {
    const suggestion = await generateLineupSuggestion(teamId, Formation.F_433);

    const submitted = await submitFinalLineup({
      userId: captainUserId, // captain
      teamId,
      formation: Formation.F_433,
      assignments: suggestion.assignments,
    });

    expect(submitted.status).toBe(LineupStatus.SUBMITTED);
    expect(submitted.isValid).toBe(true);
    expect(submitted.submittedAt).toBeDefined();
  });

  it('13. should allow room administrator to lock the submitted lineup', async () => {
    const locked = await lockTeamLineup(adminUserId, teamId);

    expect(locked.status).toBe(LineupStatus.LOCKED);
    expect(locked.lockedAt).toBeDefined();

    // Verify modifications are blocked after locking
    await expect(
      saveLineupDraft({
        userId: captainUserId,
        teamId,
        formation: Formation.F_433,
        assignments: [],
      })
    ).rejects.toThrow(/locked and can no longer be modified/i);
  });
});
