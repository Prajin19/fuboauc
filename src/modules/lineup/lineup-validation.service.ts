import { prisma } from '@/lib/prisma';
import { Formation, PlayerPosition } from '@prisma/client';
import { LineupSlotAssignment, LineupValidationResult, TacticalStrengthStats } from './types';
import { getFormationConfig, isSlotCompatible } from './formation.service';

/**
 * Validates a team's lineup selection against the selected formation, squad ownership, and position compatibility.
 */
export async function validateLineup(
  teamId: string,
  formation: Formation,
  assignments: LineupSlotAssignment[]
): Promise<LineupValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const config = getFormationConfig(formation);
  const slots = config.slots;

  // 1. Fetch team's current squad
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      squad: {
        include: { player: true },
      },
    },
  });

  if (!team) {
    return {
      isValid: false,
      errors: ['Team does not exist.'],
      warnings: [],
      stats: {
        averageRating: 0,
        goalkeeperRating: 0,
        defensiveRating: 0,
        midfieldRating: 0,
        attackingRating: 0,
      },
    };
  }

  const squadPlayerMap = new Map(team.squad.map((s) => [s.playerId, s.player]));

  // 2. Exactly 11 players check
  if (assignments.length !== 11) {
    errors.push(`A starting lineup must contain exactly 11 players (currently ${assignments.length} selected).`);
  }

  // 3. Duplicate players check
  const usedPlayerIds = new Set<string>();
  const duplicateIds = new Set<string>();

  for (const a of assignments) {
    if (usedPlayerIds.has(a.playerId)) {
      duplicateIds.add(a.playerId);
    }
    usedPlayerIds.add(a.playerId);
  }

  if (duplicateIds.size > 0) {
    errors.push('A player cannot be selected in multiple positions in the starting eleven.');
  }

  // 4. Duplicate slot check
  const usedSlotIds = new Set<string>();
  for (const a of assignments) {
    if (usedSlotIds.has(a.slotId)) {
      errors.push(`Duplicate assignment to slot: ${a.slotId}.`);
    }
    usedSlotIds.add(a.slotId);
  }

  // 5. Squad ownership & position compatibility checks
  let gkCount = 0;
  const assignedPlayers: Array<{ slot: any; player: any }> = [];

  for (const a of assignments) {
    const slot = slots.find((s) => s.slotId === a.slotId);
    if (!slot) {
      errors.push(`Invalid formation slot: ${a.slotId}.`);
      continue;
    }

    const player = squadPlayerMap.get(a.playerId);
    if (!player) {
      errors.push(`Player (ID: ${a.playerId}) does not belong to your team squad.`);
      continue;
    }

    assignedPlayers.push({ slot, player });

    // Check GK
    if (slot.isGoalkeeper) {
      gkCount++;
      if (!isSlotCompatible(slot, player)) {
        errors.push(`${player.name} is not an eligible Goalkeeper for the GK slot.`);
      }
    } else {
      if (player.primaryPosition === PlayerPosition.GK) {
        errors.push(`Goalkeeper ${player.name} cannot be positioned as an outfield player.`);
      } else if (!isSlotCompatible(slot, player)) {
        errors.push(
          `${player.name} (${player.primaryPosition}${
            player.secondaryPosition ? '/' + player.secondaryPosition : ''
          }) is not eligible for the ${slot.roleName} (${slot.assignedPosition}) position.`
        );
      }
    }
  }

  if (gkCount === 0) {
    errors.push('A goalkeeper is required for the starting eleven.');
  } else if (gkCount > 1) {
    errors.push('Only exactly 1 goalkeeper can be fielded in the starting eleven.');
  }

  // 6. Calculate Tactical Strength Ratings
  let stats: TacticalStrengthStats = {
    averageRating: 0,
    goalkeeperRating: 0,
    defensiveRating: 0,
    midfieldRating: 0,
    attackingRating: 0,
  };

  if (assignedPlayers.length > 0) {
    const totalOvr = assignedPlayers.reduce((acc, ap) => acc + ap.player.overallRating, 0);
    const avgRating = Math.round(totalOvr / assignedPlayers.length);

    const gk = assignedPlayers.find((ap) => ap.slot.isGoalkeeper)?.player;
    const defs = assignedPlayers.filter((ap) => ap.slot.positionGroup === 'DEFENDER').map((ap) => ap.player);
    const mids = assignedPlayers.filter((ap) => ap.slot.positionGroup === 'MIDFIELDER').map((ap) => ap.player);
    const atts = assignedPlayers.filter((ap) => ap.slot.positionGroup === 'ATTACKER').map((ap) => ap.player);

    const defRating =
      defs.length > 0
        ? Math.round(
            defs.reduce((acc, p) => acc + (p.defending * 0.6 + p.physical * 0.4), 0) / defs.length
          )
        : 0;

    const midRating =
      mids.length > 0
        ? Math.round(
            mids.reduce((acc, p) => acc + (p.passing * 0.5 + p.dribbling * 0.3 + p.defending * 0.2), 0) /
              mids.length
          )
        : 0;

    const attRating =
      atts.length > 0
        ? Math.round(
            atts.reduce((acc, p) => acc + (p.shooting * 0.5 + p.pace * 0.3 + p.dribbling * 0.2), 0) /
              atts.length
          )
        : 0;

    stats = {
      averageRating: avgRating,
      goalkeeperRating: gk ? gk.overallRating : 0,
      defensiveRating: defRating,
      midfieldRating: midRating,
      attackingRating: attRating,
    };
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    stats,
  };
}
