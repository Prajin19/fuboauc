import { prisma } from '@/lib/prisma';
import { SquadValidationResult } from './types';
import { POSITION_TO_GROUP } from '../players/types';

/**
 * Validates a team's squad composition and flags structural warnings.
 */
export async function validateSquadComposition(teamId: string): Promise<SquadValidationResult> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: { include: { settings: true } },
      squad: { include: { player: true } },
    },
  });

  if (!team) {
    return {
      isValid: false,
      errors: ['Team does not exist.'],
      warnings: [],
      canProduceValidEleven: false,
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const squad = team.squad;
  const maxCapacity = team.room.settings?.squadSize || 15;
  const minRequired = team.room.settings?.minPlayers || 11;

  // 1. Capacity checks
  if (squad.length > maxCapacity) {
    errors.push(`Squad capacity exceeded: Team has ${squad.length} players (maximum allowed is ${maxCapacity}).`);
  }

  // 2. Duplicate player check
  const playerIds = new Set<string>();
  for (const s of squad) {
    if (playerIds.has(s.playerId)) {
      errors.push(`Duplicate player detected in squad: ${s.player.name} (${s.playerId}).`);
    }
    playerIds.add(s.playerId);
  }

  // 3. Positional distribution
  let gks = 0;
  let defs = 0;
  let mids = 0;
  let atts = 0;

  for (const s of squad) {
    const grp = POSITION_TO_GROUP[s.player.primaryPosition];
    if (grp === 'GOALKEEPER') gks++;
    else if (grp === 'DEFENDER') defs++;
    else if (grp === 'MIDFIELDER') mids++;
    else if (grp === 'ATTACKER') atts++;
  }

  if (gks === 0) {
    warnings.push('Squad has no Goalkeeper. At least 1 Goalkeeper is strictly required for the final starting eleven.');
  }

  if (defs < 3) {
    warnings.push(`Squad has only ${defs} Defender(s). Standard football formations require at least 3-5 defenders.`);
  }

  if (mids < 2) {
    warnings.push(`Squad has only ${mids} Midfielder(s). Standard formations require at least 2-5 midfielders.`);
  }

  if (atts < 1) {
    warnings.push('Squad has no primary Attackers. At least 1-3 attackers are required for match play.');
  }

  if (squad.length < minRequired) {
    warnings.push(
      `Squad size is below recommended tournament minimum (${squad.length}/${minRequired} players). Acquire more players to build tactical depth.`
    );
  }

  const canProduceValidEleven =
    squad.length >= 11 &&
    gks >= 1 &&
    defs >= 3 &&
    defs + mids + atts >= 10;

  if (!canProduceValidEleven && squad.length >= 11) {
    warnings.push('Squad distribution currently cannot satisfy a standard 11-player formation.');
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    canProduceValidEleven,
  };
}
