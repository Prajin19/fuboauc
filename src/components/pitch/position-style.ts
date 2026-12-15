import { PositionGroup } from '@/modules/players/types';

/** Which line a position code belongs to, including the pitch-only labels (LM/RM/LWB/RWB). */
const CODE_GROUP: Record<string, PositionGroup> = {
  GK: 'GOALKEEPER',
  CB: 'DEFENDER',
  LB: 'DEFENDER',
  RB: 'DEFENDER',
  LWB: 'DEFENDER',
  RWB: 'DEFENDER',
  CDM: 'MIDFIELDER',
  CM: 'MIDFIELDER',
  CAM: 'MIDFIELDER',
  LM: 'MIDFIELDER',
  RM: 'MIDFIELDER',
  LW: 'ATTACKER',
  RW: 'ATTACKER',
  ST: 'ATTACKER',
};

/** Position tag colours by line: goalkeeper yellow, defence blue, midfield green, attack red. */
const GROUP_TAG: Record<PositionGroup, string> = {
  GOALKEEPER: 'bg-[#f5c400] text-[#111111]',
  DEFENDER: 'bg-arena-gold text-white',
  MIDFIELDER: 'bg-arena-green text-white',
  ATTACKER: 'bg-arena-rose text-white',
};

/** Dot colours for the small formation diagrams (drawn on the dark pitch green). */
export const GROUP_DOT: Record<PositionGroup, string> = {
  GOALKEEPER: '#f5c400',
  DEFENDER: '#6f97ff',
  MIDFIELDER: '#4ade80',
  ATTACKER: '#ff6b6b',
};

export function positionGroupOf(code: string): PositionGroup {
  return CODE_GROUP[code] ?? 'MIDFIELDER';
}

/** Background and text classes for a position tag. */
export function positionTag(code: string): string {
  return GROUP_TAG[positionGroupOf(code)];
}

/** A player's initials, for when there is no photo. */
export function initialsOf(name: string): string {
  return name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/** The short name shown under a pitch card: the last word of the name. */
export function shortNameOf(name: string): string {
  return name.split(' ').pop() || name;
}
