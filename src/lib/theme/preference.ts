/** A user's theme choice: what is saved per account, and how it turns into tokens. Shared by client and server. */

import { isHex } from './color';
import { findClub } from './clubs';
import { DEFAULT_DARK, DEFAULT_LIGHT, ThemeMode, ThemeTokens, buildKitTheme } from './tokens';

export type ThemePreference =
  | { kind: 'default'; mode: ThemeMode }
  | { kind: 'club'; club: string; kit: 'home' | 'away' }
  | { kind: 'custom'; mode: ThemeMode; primary: string; secondary: string };

export const DEFAULT_PREFERENCE: ThemePreference = { kind: 'default', mode: 'light' };

const MODES = ['light', 'dark'];

/** A valid preference from untrusted input (request body, local storage), or null. Club ids must exist. */
export function parseThemePreference(input: unknown): ThemePreference | null {
  if (!input || typeof input !== 'object') return null;
  const x = input as Record<string, unknown>;
  if (x.kind === 'default' && MODES.includes(x.mode as string)) {
    return { kind: 'default', mode: x.mode as ThemeMode };
  }
  if (x.kind === 'club' && typeof x.club === 'string' && (x.kit === 'home' || x.kit === 'away') && findClub(x.club)) {
    return { kind: 'club', club: x.club, kit: x.kit };
  }
  if (x.kind === 'custom' && MODES.includes(x.mode as string) && isHex(x.primary) && isHex(x.secondary)) {
    return { kind: 'custom', mode: x.mode as ThemeMode, primary: x.primary.toLowerCase(), secondary: x.secondary.toLowerCase() };
  }
  return null;
}

export function samePreference(a: ThemePreference, b: ThemePreference) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Home kits are always light, Away kits always dark: for every club and for Auction Arena's own default. */
export function resolveTheme(pref: ThemePreference): { mode: ThemeMode; tokens: ThemeTokens } {
  if (pref.kind === 'club') {
    const club = findClub(pref.club);
    if (club) {
      const kit = pref.kit === 'home' ? club.home : club.away;
      const mode: ThemeMode = pref.kit === 'home' ? 'light' : 'dark';
      return { mode, tokens: buildKitTheme(mode, kit.primary, kit.secondary) };
    }
    return { mode: 'light', tokens: DEFAULT_LIGHT };
  }
  if (pref.kind === 'custom') {
    return { mode: pref.mode, tokens: buildKitTheme(pref.mode, pref.primary, pref.secondary) };
  }
  return pref.mode === 'dark' ? { mode: 'dark', tokens: DEFAULT_DARK } : { mode: 'light', tokens: DEFAULT_LIGHT };
}

export function describePreference(pref: ThemePreference): string {
  if (pref.kind === 'club') {
    const club = findClub(pref.club);
    return `${club ? club.name : 'Club'} · ${pref.kit === 'home' ? 'Home Kit' : 'Away Kit'}`;
  }
  if (pref.kind === 'custom') return `Custom · ${pref.mode === 'dark' ? 'Dark' : 'Light'}`;
  return `Default · ${pref.mode === 'dark' ? 'Dark' : 'Light'}`;
}
