import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { CLUBS, findClub } from '../src/lib/theme/clubs';
import { contrast, luminance, isHex, toChannels } from '../src/lib/theme/color';
import { DEFAULT_DARK, DEFAULT_LIGHT, TOKEN_NAMES, ThemeTokens, buildKitTheme } from '../src/lib/theme/tokens';
import { parseThemePreference, resolveTheme } from '../src/lib/theme/preference';

/** [text token, background token, minimum contrast]: every pairing the pages rely on. */
const READABLE: Array<[keyof ThemeTokens, keyof ThemeTokens, number]> = [
  ['ink', 'canvas', 7],
  ['ink', 'card', 7],
  ['ink', 'surface', 7],
  ['ink', 'tint', 7],
  ['charcoal', 'surface', 4.5],
  ['muted', 'canvas', 4.5],
  ['muted', 'surface', 4.5],
  ['emph', 'canvas', 4.5],
  ['on-emph', 'emph', 4.5],
  ['on-ink-fill', 'ink-fill', 4.5],
  ['ink-accent', 'ink-fill', 4.5],
  ['ink-danger', 'ink-fill', 4.5],
  ['on-accent', 'accent', 4.5],
  ['accent-text', 'canvas', 4.5],
  ['accent-text', 'surface', 4.5],
  ['accent-text', 'tint', 4.5],
  ['on-danger', 'danger', 4.5],
  ['danger-text', 'canvas', 4.5],
  ['danger-text', 'surface', 4.5],
  ['on-band', 'band', 4.5],
  ['on-band', 'pitch', 4.5],
  ['band-muted', 'band', 4.5],
  ['band-accent', 'band', 4.5],
  ['band-danger', 'band', 4.5],
  ['pitch-text', 'canvas', 4.5],
];

function unreadable(t: ThemeTokens) {
  return READABLE.filter(([fg, bg, min]) => contrast(t[fg], t[bg]) < min).map(
    ([fg, bg, min]) => `${fg} on ${bg}: ${contrast(t[fg], t[bg]).toFixed(2)} < ${min}`
  );
}

/** Small deterministic PRNG so the random kits are the same on every run. */
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const randomHex = (r: () => number) => '#' + Math.floor(r() * 0xffffff).toString(16).padStart(6, '0');

describe('Theme engine', () => {
  it('keeps Default Light at the colours the site has always used', () => {
    expect(DEFAULT_LIGHT.canvas).toBe('#ffffff');
    expect(DEFAULT_LIGHT.ink).toBe('#111111');
    expect(DEFAULT_LIGHT.accent).toBe('#007d48');
    expect(DEFAULT_LIGHT['accent-hover']).toBe('#00925a');
    expect(DEFAULT_LIGHT.danger).toBe('#d30005');
    expect(DEFAULT_LIGHT.muted).toBe('#707072');
    expect(DEFAULT_LIGHT.pitch).toBe('#0d2818');
    expect(DEFAULT_LIGHT['ink-signal']).toBe('#4ade80');
  });

  it('has the stylesheet defaults equal to Default Light, token for token', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8');
    for (const name of TOKEN_NAMES) {
      const m = css.match(new RegExp(`--c-${name}: (\\d+ \\d+ \\d+);`));
      expect(m, `--c-${name} in globals.css`).not.toBeNull();
      expect(m![1], name).toBe(toChannels(DEFAULT_LIGHT[name]));
    }
  });

  it('defines every token in both defaults with valid colours', () => {
    for (const theme of [DEFAULT_LIGHT, DEFAULT_DARK]) {
      for (const name of TOKEN_NAMES) expect(isHex(theme[name]), name).toBe(true);
    }
  });

  it('keeps Default Dark readable', () => {
    expect(unreadable(DEFAULT_DARK)).toEqual([]);
    expect(luminance(DEFAULT_DARK.canvas)).toBeLessThan(0.02);
  });

  it('lists the 15 clubs with valid, unique ids and the provided kit colours', () => {
    expect(CLUBS).toHaveLength(15);
    expect(new Set(CLUBS.map((c) => c.id)).size).toBe(15);
    for (const c of CLUBS) {
      expect(c.id).toMatch(/^[a-z0-9-]+$/);
      for (const hex of [c.home.primary, c.home.secondary, c.away.primary, c.away.secondary]) expect(isHex(hex)).toBe(true);
    }
    expect(findClub('real-madrid')!.home).toMatchObject({ primary: '#ffffff', secondary: '#13382c' });
    expect(findClub('arsenal')!.away).toMatchObject({ primary: '#132257', secondary: '#fde100' });
    expect(findClub('borussia-dortmund')!.home).toMatchObject({ primary: '#fde100', secondary: '#000000' });
    expect(findClub('tottenham-hotspur')!.away).toMatchObject({ primary: '#0b132b', secondary: '#ff4e88' });
  });

  it('makes every Home kit a readable light theme and every Away kit a readable dark theme', () => {
    for (const c of CLUBS) {
      const home = resolveTheme({ kind: 'club', club: c.id, kit: 'home' });
      const away = resolveTheme({ kind: 'club', club: c.id, kit: 'away' });
      expect(home.mode).toBe('light');
      expect(away.mode).toBe('dark');
      expect(luminance(home.tokens.canvas), `${c.name} home canvas`).toBeGreaterThan(0.9);
      expect(luminance(away.tokens.canvas), `${c.name} away canvas`).toBeLessThan(0.02);
      expect(unreadable(home.tokens), `${c.name} home`).toEqual([]);
      expect(unreadable(away.tokens), `${c.name} away`).toEqual([]);
    }
  });

  it('keeps any custom pair of colours readable, light or dark', () => {
    const r = rng(2027);
    const edge = ['#ffffff', '#000000', '#808080', '#ffff00', '#00ffff', '#ff0000', '#777777'];
    const pairs: Array<[string, string]> = [];
    for (const a of edge) for (const b of edge) pairs.push([a, b]);
    for (let i = 0; i < 150; i++) pairs.push([randomHex(r), randomHex(r)]);
    for (const [p, s] of pairs) {
      for (const mode of ['light', 'dark'] as const) {
        const t = buildKitTheme(mode, p, s);
        expect(unreadable(t), `${mode} ${p} ${s}`).toEqual([]);
        for (const name of TOKEN_NAMES) expect(isHex(t[name]), `${mode} ${p} ${s} ${name}`).toBe(true);
      }
    }
  });

  it('accepts only well-formed theme choices', () => {
    expect(parseThemePreference({ kind: 'default', mode: 'dark' })).toEqual({ kind: 'default', mode: 'dark' });
    expect(parseThemePreference({ kind: 'club', club: 'chelsea', kit: 'away' })).toEqual({ kind: 'club', club: 'chelsea', kit: 'away' });
    expect(parseThemePreference({ kind: 'custom', mode: 'light', primary: '#AA0000', secondary: '#00ff00' })).toEqual({
      kind: 'custom',
      mode: 'light',
      primary: '#aa0000',
      secondary: '#00ff00',
    });
    for (const bad of [
      null,
      'dark',
      { kind: 'default', mode: 'sepia' },
      { kind: 'club', club: 'not-a-club', kit: 'home' },
      { kind: 'club', club: 'chelsea', kit: 'third' },
      { kind: 'custom', mode: 'dark', primary: 'red', secondary: '#000000' },
      { kind: 'custom', mode: 'dark', primary: '#fff', secondary: '#000000' },
      { kind: 'custom', mode: 'dark', primary: '#ffffff;background:url(x)', secondary: '#000000' },
    ]) {
      expect(parseThemePreference(bad)).toBeNull();
    }
  });
});
