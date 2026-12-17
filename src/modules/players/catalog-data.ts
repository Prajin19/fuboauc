import { POSITION_RATING_FIELD, POSITIONS, STAT_LABELS } from './positions';
import type { PlayerCatalogFields } from './types';

const SET_PIECE_KEYS = ['shortFkTaker', 'longFkTaker', 'captaincy', 'fkTaker2', 'leftCkTaker', 'rightCkTaker', 'pkTaker', 'joinsAttack'] as const;

/** Every catalog column of a player (stats, set pieces, position ratings), as the Player table stores them. */
export function catalogData(p: PlayerCatalogFields): PlayerCatalogFields {
  const keys = [
    ...(Object.keys(STAT_LABELS) as Array<keyof typeof STAT_LABELS>),
    ...POSITIONS.map((pos) => POSITION_RATING_FIELD[pos]),
    ...SET_PIECE_KEYS,
  ];
  return Object.fromEntries(keys.map((k) => [k, p[k]])) as unknown as PlayerCatalogFields;
}
