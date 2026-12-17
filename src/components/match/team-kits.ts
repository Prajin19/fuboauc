/**
 * Match kits: the colours each team wears in a replay. Like the turf and the referee's card these
 * are fixed in-game colours, not theme tokens, so a team looks the same in every UI theme and the
 * two sides never look alike. A colour word in the team name picks its kit ("Red Lions" play in
 * red); otherwise the name picks one, always the same. When the two kits are too alike, the away
 * side changes, as in real football. No green kits: they would vanish on the pitch.
 */

export interface Kit {
  id: string;
  /** Shirt colour. */
  shirt: string;
  /** Shirt number and name text on the shirt colour (at least 4.5:1). */
  number: string;
  /** Outline that keeps the shirt visible on the pitch and on light or dark pages. */
  outline: string;
}

export const KITS: readonly Kit[] = [
  { id: 'red', shirt: '#d7262e', number: '#ffffff', outline: '#ffffff' },
  { id: 'blue', shirt: '#1f5fd1', number: '#ffffff', outline: '#ffffff' },
  { id: 'white', shirt: '#f4f4f2', number: '#141414', outline: '#141414' },
  { id: 'yellow', shirt: '#ffd21f', number: '#141414', outline: '#141414' },
  { id: 'sky', shirt: '#79c0ee', number: '#0b2540', outline: '#0b2540' },
  { id: 'black', shirt: '#1b1b1d', number: '#ffffff', outline: '#ffffff' },
  { id: 'orange', shirt: '#ff7a1a', number: '#141414', outline: '#141414' },
  { id: 'purple', shirt: '#7b3fc4', number: '#ffffff', outline: '#ffffff' },
  { id: 'claret', shirt: '#8c1d40', number: '#ffffff', outline: '#ffffff' },
  { id: 'pink', shirt: '#f0569a', number: '#141414', outline: '#141414' },
  { id: 'navy', shirt: '#1a2b5c', number: '#ffffff', outline: '#ffffff' },
  { id: 'silver', shirt: '#b9bec6', number: '#141414', outline: '#141414' },
];

const HINTS: Array<[RegExp, string]> = [
  [/\b(red|reds|scarlet|crimson|ruby)\b/i, 'red'],
  [/\b(blue|blues|royal|cobalt)\b/i, 'blue'],
  [/\b(white|whites|snow|ivory)\b/i, 'white'],
  [/\b(yellow|gold|golden|amber|canary)\b/i, 'yellow'],
  [/\b(sky|azure|celeste)\b/i, 'sky'],
  [/\b(black|dark|shadow|night|raven)\b/i, 'black'],
  [/\b(orange|tangerine|flame)\b/i, 'orange'],
  [/\b(purple|violet|lilac)\b/i, 'purple'],
  [/\b(claret|maroon|burgundy|wine)\b/i, 'claret'],
  [/\b(pink|rose|magenta)\b/i, 'pink'],
  [/\b(navy|marine|ocean)\b/i, 'navy'],
  [/\b(silver|grey|gray|steel|iron)\b/i, 'silver'],
];

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** How different two colours look ("redmean" weighted RGB distance, 0 to about 765). */
export function colourDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const rm = (r1 + r2) / 2;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

/** Two kits a viewer could mix up at a glance. */
export const CLASH_DISTANCE = 235;
export const kitsClash = (a: Kit, b: Kit) => a.id === b.id || colourDistance(a.shirt, b.shirt) < CLASH_DISTANCE;

/** The team's own kit: from a colour in its name, else from its name. */
export function firstChoiceKit(name: string): Kit {
  for (const [re, id] of HINTS) if (re.test(name)) return KITS.find((k) => k.id === id)!;
  return KITS[hash(name.trim().toLowerCase()) % KITS.length];
}

/** Both kits for a match: home wears its own; away wears its own unless the two clash. */
export function matchKits(homeName: string, awayName: string): { home: Kit; away: Kit } {
  const home = firstChoiceKit(homeName);
  const own = firstChoiceKit(awayName);
  if (!kitsClash(home, own)) return { home, away: own };
  // Its change kit: the next one in its own order that does not clash with the home kit.
  const start = hash(`${awayName.trim().toLowerCase()}#away`) % KITS.length;
  for (let i = 0; i < KITS.length; i++) {
    const k = KITS[(start + i) % KITS.length];
    if (!kitsClash(home, k)) return { home, away: k };
  }
  return { home, away: KITS.find((k) => k.id !== home.id)! };
}

/** Relative luminance (WCAG), for the contrast checks. */
export function luminance(hex: string): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = rgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
