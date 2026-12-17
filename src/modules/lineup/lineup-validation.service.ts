import { prisma } from '@/lib/prisma';
import { Formation } from '@prisma/client';
import { LineupSlotAssignment, LineupValidationResult, TacticalStrengthStats } from './types';
import { getFormationConfig, isSlotCompatible } from './formation.service';
import { lineupStrength } from '../simulation/rating-inputs';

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
  const assignedPlayers: Array<{ slot: (typeof slots)[number]; player: NonNullable<ReturnType<typeof squadPlayerMap.get>> }> = [];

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

    // A player may take any place he is rated above 40 at; his strength there is that rating.
    if (slot.isGoalkeeper) gkCount++;
    if (!isSlotCompatible(slot, player)) {
      errors.push(`${player.name} cannot play ${slot.roleName} (${slot.assignedPosition}).`);
    }
  }

  const formationGoalkeepers = slots.filter((s) => s.isGoalkeeper).length;
  if (formationGoalkeepers !== 1) {
    errors.push(`A formation needs exactly 1 goalkeeper place (${config.code} has ${formationGoalkeepers}).`);
  }
  if (gkCount === 0) {
    errors.push('A goalkeeper is required for the starting eleven.');
  } else if (gkCount > 1) {
    errors.push('Only exactly 1 goalkeeper can be fielded in the starting eleven.');
  }

  // 6. Team ratings for the match engine: each player's rating at his place.
  const stats: TacticalStrengthStats = lineupStrength(assignedPlayers);

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    stats,
  };
}
