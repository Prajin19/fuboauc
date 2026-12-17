import { prisma } from '@/lib/prisma';
import { Formation, LineupStatus, PlayerPosition, Prisma } from '@prisma/client';
import {
  LineupSlotAssignment,
  FinalLineupDetails,
  PlayerInSlot,
  TacticalStrengthStats,
} from './types';
import { DEFAULT_FORMATION, getFormationConfig, isSlotCompatible } from './formation.service';
import { playablePositionsOf } from '../players/positions';
import { validateLineup } from './lineup-validation.service';
import { POSITION_TO_GROUP } from '../players/types';
import { SquadPlayerItem } from '../squad/types';

export class LineupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LineupError';
  }
}

/** Refusal for locking a team's eleven for it (the admin's lock and auto-lock routes). */
export const ELEVENS_ARE_LOCKED_BY_TEAMS =
  'Each team locks its own eleven with Lock Eleven; elevens not locked when squad submission ends are locked automatically.';

export const SUBMISSION_DEADLINE_PASSED =
  'Squad submission has closed: elevens can no longer be changed (any eleven not locked was locked automatically).';

/**
 * Whether the room's squad submission deadline has passed (or the tournament has started):
 * from then on only the automatic lock may write an eleven.
 */
export async function isSubmissionClosed(roomId: string, now = Date.now()): Promise<boolean> {
  // Loaded on use: the room phase module itself depends on this one.
  const { getRoomPhase } = await import('../rooms/room-phase.service');
  const phase = await getRoomPhase(roomId);
  if (phase.phase === 'SIMULATION' || phase.phase === 'DONE') return true;
  return phase.phase === 'SQUAD_SUBMISSION' && phase.phaseEndsAt !== null && Date.parse(phase.phaseEndsAt) <= now;
}

async function assertSubmissionOpen(roomId: string): Promise<void> {
  if (await isSubmissionClosed(roomId)) throw new LineupError(SUBMISSION_DEADLINE_PASSED);
}

/**
 * Lineup writes of one team run one at a time (team row lock), and each reads the lineup
 * again under that lock: a locked eleven can never be overwritten by a write that started
 * before the lock.
 */
async function lockTeamForLineupWrite(tx: Prisma.TransactionClient, teamId: string) {
  await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR NO KEY UPDATE`;
  const current = await tx.finalLineup.findUnique({ where: { teamId } });
  if (current?.status === LineupStatus.LOCKED) {
    throw new LineupError('This lineup is locked and can no longer be modified.');
  }
  return current;
}

/**
 * Retrieves or creates a team's lineup record with full starting eleven and bench lists.
 */
export async function getOrCreateTeamLineup(
  teamId: string,
  currentUserId?: string
): Promise<FinalLineupDetails> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: true,
      members: true,
      squad: {
        include: { player: true },
        // Rating-neutral order (hidden ratings must not be inferable from bench order).
        orderBy: [{ purchasePrice: 'desc' }, { player: { name: 'asc' } }],
      },
      finalLineup: {
        include: {
          players: {
            include: { player: true },
          },
        },
      },
    },
  });

  if (!team) {
    throw new LineupError('Team not found.');
  }

  const isCaptain = currentUserId ? team.captainId === currentUserId : false;
  const isMember = currentUserId ? team.members.some((m) => m.userId === currentUserId) : false;
  const canEdit =
    (isCaptain || isMember) && team.finalLineup?.status !== LineupStatus.LOCKED && !(await isSubmissionClosed(team.roomId));

  // If lineup doesn't exist yet, create initial draft
  let lineup = team.finalLineup;
  if (!lineup) {
    lineup = await prisma.finalLineup.create({
      data: {
        teamId: team.id,
        roomId: team.roomId,
        formation: DEFAULT_FORMATION,
        status: LineupStatus.DRAFT,
        version: 1,
      },
      include: {
        players: {
          include: { player: true },
        },
      },
    });
  }

  const formationConfig = getFormationConfig(lineup.formation);
  const slots = formationConfig.slots;

  // Map squad players
  const squadMap = new Map<string, SquadPlayerItem>();
  for (const s of team.squad) {
    const p = s.player;
    squadMap.set(p.id, {
      id: s.id,
      playerId: p.id,
      name: p.name,
      photoUrl: p.photoUrl,
      primaryPosition: p.primaryPosition,
      secondaryPosition: p.secondaryPosition,
      positionGroup: POSITION_TO_GROUP[p.primaryPosition],
      nationality: p.nationality,
      age: p.age,
      playablePositions: playablePositionsOf(p),
      purchasePrice: s.purchasePrice,
      acquiredVia: s.acquiredVia,
      acquiredAt: s.acquiredAt.toISOString(),
    });
  }

  // Build startingXI array
  const startingXIPlayerIds = new Set<string>();
  const startingXI: PlayerInSlot[] = slots.map((slot) => {
    const assigned = lineup!.players.find((p) => p.slotId === slot.slotId);
    let playerItem: SquadPlayerItem | null = null;
    let isEligible = false;
    let eligibilityReason: string | undefined = undefined;

    if (assigned && squadMap.has(assigned.playerId)) {
      playerItem = squadMap.get(assigned.playerId)!;
      startingXIPlayerIds.add(assigned.playerId);
      isEligible = isSlotCompatible(slot, playerItem);
      if (!isEligible) {
        eligibilityReason = `Cannot play ${slot.assignedPosition}`;
      }
    }

    return {
      slot,
      player: playerItem,
      isEligible,
      eligibilityReason,
    };
  });

  // Bench is all squad members NOT in the startingXI
  const bench: SquadPlayerItem[] = team.squad
    .filter((s) => !startingXIPlayerIds.has(s.playerId))
    .map((s) => squadMap.get(s.playerId)!);

  // Positional selection counts (the same figures the lineup page shows). The
  // rating-derived strength values remain stored on the lineup for simulation only.
  const filledSlots = startingXI.filter((ps) => ps.player !== null);
  const stats: TacticalStrengthStats = {
    averageRating: filledSlots.length,
    goalkeeperRating: filledSlots.some((ps) => ps.slot.isGoalkeeper) ? 1 : 0,
    defensiveRating: filledSlots.filter((ps) => ps.slot.positionGroup === 'DEFENDER').length,
    midfieldRating: filledSlots.filter((ps) => ps.slot.positionGroup === 'MIDFIELDER').length,
    attackingRating: filledSlots.filter((ps) => ps.slot.positionGroup === 'ATTACKER').length,
  };

  return {
    id: lineup.id,
    teamId: team.id,
    teamName: team.name,
    roomId: team.roomId,
    roomCode: team.room.code,
    formation: lineup.formation,
    status: lineup.status,
    version: lineup.version,
    submittedAt: lineup.submittedAt ? lineup.submittedAt.toISOString() : null,
    lockedAt: lineup.lockedAt ? lineup.lockedAt.toISOString() : null,
    isValid: lineup.isValid,
    stats,
    startingXI,
    bench,
    isCaptain,
    canEdit,
  };
}

export interface SaveLineupInput {
  userId: string;
  teamId: string;
  formation: Formation;
  assignments: LineupSlotAssignment[];
  expectedVersion?: number;
}

/**
 * Saves a lineup draft with optimistic concurrency checks.
 */
export async function saveLineupDraft(input: SaveLineupInput): Promise<FinalLineupDetails> {
  const { userId, teamId, formation, assignments, expectedVersion } = input;

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: true,
      members: true,
      finalLineup: true,
    },
  });

  if (!team) {
    throw new LineupError('Team not found.');
  }

  const isCaptain = team.captainId === userId;
  const isMember = team.members.some((m) => m.userId === userId);
  if (!isCaptain && !isMember) {
    throw new LineupError('Unauthorized: You are not a member of this team.');
  }

  const existingLineup = team.finalLineup;
  if (existingLineup && existingLineup.status === LineupStatus.LOCKED) {
    throw new LineupError('This lineup is locked and can no longer be modified.');
  }
  await assertSubmissionOpen(team.roomId);

  // Concurrency check
  if (existingLineup && expectedVersion !== undefined && existingLineup.version !== expectedVersion) {
    throw new LineupError(
      'A newer lineup draft was saved by another team member. Please refresh and review the latest changes.'
    );
  }

  // Run validation
  const validation = await validateLineup(teamId, formation, assignments);
  const formationConfig = getFormationConfig(formation);
  const slotMap = new Map(formationConfig.slots.map((s) => [s.slotId, s]));

  await prisma.$transaction(async (tx) => {
    const current = await lockTeamForLineupWrite(tx, teamId);
    let lineupId = current?.id;

    if (!current) {
      const created = await tx.finalLineup.create({
        data: {
          teamId,
          roomId: team.roomId,
          formation,
          status: LineupStatus.DRAFT,
          isValid: validation.isValid,
          averageRating: validation.stats.averageRating,
          goalkeeperRating: validation.stats.goalkeeperRating,
          defensiveRating: validation.stats.defensiveRating,
          midfieldRating: validation.stats.midfieldRating,
          attackingRating: validation.stats.attackingRating,
          version: 1,
        },
      });
      lineupId = created.id;
    } else {
      // Clear old players
      await tx.finalLineupPlayer.deleteMany({
        where: { lineupId: current.id },
      });

      // Update lineup
      await tx.finalLineup.update({
        where: { id: current.id },
        data: {
          formation,
          status: LineupStatus.DRAFT,
          isValid: validation.isValid,
          averageRating: validation.stats.averageRating,
          goalkeeperRating: validation.stats.goalkeeperRating,
          defensiveRating: validation.stats.defensiveRating,
          midfieldRating: validation.stats.midfieldRating,
          attackingRating: validation.stats.attackingRating,
          version: { increment: 1 },
        },
      });
    }

    // Insert assigned players
    for (const a of assignments) {
      const slot = slotMap.get(a.slotId);
      if (slot) {
        await tx.finalLineupPlayer.create({
          data: {
            lineupId: lineupId!,
            playerId: a.playerId,
            slotId: a.slotId,
            assignedPosition: slot.assignedPosition,
            pitchCoordinateX: slot.pitchCoordinateX,
            pitchCoordinateY: slot.pitchCoordinateY,
            isGoalkeeper: slot.isGoalkeeper,
          },
        });
      }
    }
  });

  return await getOrCreateTeamLineup(teamId, userId);
}

/**
 * Submits the final eleven lineup. Requires full validation to pass and captain authorization.
 */
export async function submitFinalLineup(input: SaveLineupInput): Promise<FinalLineupDetails> {
  const { userId, teamId, formation, assignments, expectedVersion } = input;

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: true,
      members: true,
      finalLineup: true,
    },
  });

  if (!team) {
    throw new LineupError('Team not found.');
  }

  const isCaptain = team.captainId === userId;
  if (!isCaptain) {
    throw new LineupError('Only the team captain can submit the final playing eleven.');
  }

  if (team.finalLineup?.status === LineupStatus.LOCKED) {
    throw new LineupError('Lineup is locked and cannot be resubmitted.');
  }
  await assertSubmissionOpen(team.roomId);

  // Concurrency check
  if (
    team.finalLineup &&
    expectedVersion !== undefined &&
    team.finalLineup.version !== expectedVersion
  ) {
    throw new LineupError('Version mismatch: Lineup was modified. Please reload before submitting.');
  }

  // Strict Validation
  const validation = await validateLineup(teamId, formation, assignments);
  if (!validation.isValid) {
    throw new LineupError(
      `Lineup submission failed: ${validation.errors.join(' ')}`
    );
  }

  const formationConfig = getFormationConfig(formation);
  const slotMap = new Map(formationConfig.slots.map((s) => [s.slotId, s]));
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    const current = await lockTeamForLineupWrite(tx, teamId);
    let lineupId = current?.id;

    if (!current) {
      const created = await tx.finalLineup.create({
        data: {
          teamId,
          roomId: team.roomId,
          formation,
          status: LineupStatus.SUBMITTED,
          submittedAt: now,
          isValid: true,
          averageRating: validation.stats.averageRating,
          goalkeeperRating: validation.stats.goalkeeperRating,
          defensiveRating: validation.stats.defensiveRating,
          midfieldRating: validation.stats.midfieldRating,
          attackingRating: validation.stats.attackingRating,
          version: 1,
        },
      });
      lineupId = created.id;
    } else {
      await tx.finalLineupPlayer.deleteMany({
        where: { lineupId: current.id },
      });

      await tx.finalLineup.update({
        where: { id: current.id },
        data: {
          formation,
          status: LineupStatus.SUBMITTED,
          submittedAt: now,
          isValid: true,
          averageRating: validation.stats.averageRating,
          goalkeeperRating: validation.stats.goalkeeperRating,
          defensiveRating: validation.stats.defensiveRating,
          midfieldRating: validation.stats.midfieldRating,
          attackingRating: validation.stats.attackingRating,
          version: { increment: 1 },
        },
      });
    }

    for (const a of assignments) {
      const slot = slotMap.get(a.slotId);
      if (slot) {
        await tx.finalLineupPlayer.create({
          data: {
            lineupId: lineupId!,
            playerId: a.playerId,
            slotId: a.slotId,
            assignedPosition: slot.assignedPosition,
            pitchCoordinateX: slot.pitchCoordinateX,
            pitchCoordinateY: slot.pitchCoordinateY,
            isGoalkeeper: slot.isGoalkeeper,
          },
        });
      }
    }
  });

  return await getOrCreateTeamLineup(teamId, userId);
}

export interface LockElevenInput {
  /** The captain locking; null for the automatic lock when squad submission ends. */
  userId: string | null;
  teamId: string;
  formation: Formation;
  assignments: LineupSlotAssignment[];
}

/**
 * Lock Eleven: the team's final starting eleven, saved as LOCKED in one step. It must pass
 * the full lineup check: exactly 11 players, all from the team's own squad, nobody twice,
 * one goalkeeper in goal and every player rated above 40 at his place. A team locks
 * once; afterwards its eleven cannot change (drafts, submissions and a second lock are
 * refused), and after the submission deadline only the automatic lock may lock.
 */
export async function lockEleven(input: LockElevenInput): Promise<FinalLineupDetails> {
  const { userId, teamId, formation, assignments } = input;

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { id: true, roomId: true, captainId: true },
  });
  if (!team) {
    throw new LineupError('Team not found.');
  }
  if (userId !== null && team.captainId !== userId) {
    throw new LineupError('Only the team captain can lock the starting eleven.');
  }
  const existing = await prisma.finalLineup.findUnique({ where: { teamId }, select: { status: true } });
  if (existing?.status === LineupStatus.LOCKED) {
    throw new LineupError('This eleven is already locked and cannot be changed.');
  }
  // After the deadline only the automatic lock (no user) may lock an eleven.
  if (userId !== null) await assertSubmissionOpen(team.roomId);

  const validation = await validateLineup(teamId, formation, assignments);
  if (!validation.isValid) {
    throw new LineupError(`Cannot lock this eleven: ${validation.errors.join(' ')}`);
  }

  const slotMap = new Map(getFormationConfig(formation).slots.map((s) => [s.slotId, s]));
  const now = new Date();
  const values = {
    formation,
    status: LineupStatus.LOCKED,
    submittedAt: now,
    lockedAt: now,
    isValid: true,
    averageRating: validation.stats.averageRating,
    goalkeeperRating: validation.stats.goalkeeperRating,
    defensiveRating: validation.stats.defensiveRating,
    midfieldRating: validation.stats.midfieldRating,
    attackingRating: validation.stats.attackingRating,
  };

  await prisma.$transaction(async (tx) => {
    let current;
    try {
      current = await lockTeamForLineupWrite(tx, teamId);
    } catch (err) {
      if (err instanceof LineupError) throw new LineupError('This eleven is already locked and cannot be changed.');
      throw err;
    }

    let lineupId = current?.id;
    if (!current) {
      const created = await tx.finalLineup.create({
        data: { teamId, roomId: team.roomId, ...values, version: 1 },
      });
      lineupId = created.id;
    } else {
      await tx.finalLineupPlayer.deleteMany({ where: { lineupId: current.id } });
      await tx.finalLineup.update({
        where: { id: current.id },
        data: { ...values, version: { increment: 1 } },
      });
    }

    for (const a of assignments) {
      const slot = slotMap.get(a.slotId);
      if (slot) {
        await tx.finalLineupPlayer.create({
          data: {
            lineupId: lineupId!,
            playerId: a.playerId,
            slotId: a.slotId,
            assignedPosition: slot.assignedPosition,
            pitchCoordinateX: slot.pitchCoordinateX,
            pitchCoordinateY: slot.pitchCoordinateY,
            isGoalkeeper: slot.isGoalkeeper,
          },
        });
      }
    }
  });

  return await getOrCreateTeamLineup(teamId, userId ?? team.captainId);
}

/**
 * Locks a submitted lineup (e.g. at tournament freeze deadline).
 */
export async function lockTeamLineup(adminUserId: string, teamId: string): Promise<FinalLineupDetails> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: { room: true, finalLineup: true },
  });

  if (!team) throw new LineupError('Team not found.');
  if (team.room.adminId !== adminUserId) {
    throw new LineupError('Only the room administrator can lock team lineups.');
  }

  if (!team.finalLineup || !team.finalLineup.isValid) {
    throw new LineupError('Cannot lock an invalid or unsubmitted lineup.');
  }

  await prisma.finalLineup.update({
    where: { id: team.finalLineup.id },
    data: {
      status: LineupStatus.LOCKED,
      lockedAt: new Date(),
    },
  });

  return await getOrCreateTeamLineup(teamId, adminUserId);
}
