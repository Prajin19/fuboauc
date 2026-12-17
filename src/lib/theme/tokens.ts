/**
 * Design tokens for every theme. Each token becomes a CSS variable `--c-<name>` holding "r g b", and
 * tailwind.config.ts maps the colour names the pages use (ink, canvas, arena-green...) onto them.
 *
 * Roles:
 * - canvas, card, surface (wells, inputs), surface-2 (hover), hairline(-soft): the page and its rules.
 * - ink (main text and strong rules), charcoal, muted, emph (the old "gold" role) and on-emph.
 * - ink-fill: solid dark fills (top bar, selected chips, dark buttons); ink-* are the colours read on it.
 * - accent: the green role (calls to action, success, selection); accent-text reads on the canvas,
 *   accent-ink is a dark mark on the accent, tint is the pale (or deep) accent wash.
 * - danger: the red role; danger-text reads on the canvas.
 * - band: hero bands and the footer; band-* are the colours read on it. pitch*: deep band variants,
 *   pitch-text the same colour made readable as text on the page (the legends category).
 */

import { BLACK, WHITE, contrast, ensureContrast, hue, isNeutral, luminance, mix, readableOn, saturation, textOn } from './color';

export const TOKEN_NAMES = [
  'canvas', 'card', 'surface', 'surface-2', 'hairline', 'hairline-soft',
  'ink', 'charcoal', 'muted', 'emph', 'on-emph',
  'ink-fill', 'ink-fill-2', 'on-ink-fill', 'ink-accent', 'ink-danger', 'ink-signal', 'ink-signal-danger',
  'accent', 'on-accent', 'accent-hover', 'accent-text', 'accent-ink', 'tint',
  'danger', 'on-danger', 'danger-text',
  'band', 'on-band', 'band-muted', 'band-accent', 'band-danger', 'band-signal', 'band-signal-danger',
  'pitch', 'pitch-2', 'pitch-3', 'pitch-4', 'pitch-text',
  'primary', 'on-primary', 'secondary', 'on-secondary', 'secondary-strong', 'nav', 'on-nav', 'nav-muted',
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];
/** Token values as hex colours. */
export type ThemeTokens = Record<TokenName, string>;
export type ThemeMode = 'light' | 'dark';

/** Default Light (the Home kit of Auction Arena): exactly the colours the site has always used. */
export const DEFAULT_LIGHT: ThemeTokens = {
  canvas: '#ffffff',
  card: '#ffffff',
  surface: '#f5f5f5',
  'surface-2': '#e5e5e5',
  hairline: '#cacacb',
  'hairline-soft': '#e5e5e5',
  ink: '#111111',
  charcoal: '#39393b',
  muted: '#707072',
  emph: '#2b2b2e',
  'on-emph': '#ffffff',
  'ink-fill': '#111111',
  'ink-fill-2': '#39393b',
  'on-ink-fill': '#ffffff',
  'ink-accent': '#007d48',
  'ink-danger': '#d30005',
  'ink-signal': '#4ade80',
  'ink-signal-danger': '#ff6b6b',
  accent: '#007d48',
  'on-accent': '#ffffff',
  'accent-hover': '#00925a',
  'accent-text': '#007d48',
  'accent-ink': '#111111',
  tint: '#e9f4ee',
  danger: '#d30005',
  'on-danger': '#ffffff',
  'danger-text': '#d30005',
  band: '#111111',
  'on-band': '#ffffff',
  'band-muted': '#949494',
  'band-accent': '#007d48',
  'band-danger': '#d30005',
  'band-signal': '#4ade80',
  'band-signal-danger': '#ff6b6b',
  pitch: '#0d2818',
  'pitch-2': '#12341f',
  'pitch-3': '#1a4a2c',
  'pitch-4': '#2f8f5b',
  'pitch-text': '#0d2818',
  primary: '#111111',
  'on-primary': '#ffffff',
  secondary: '#007d48',
  'on-secondary': '#ffffff',
  'secondary-strong': '#007d48',
  nav: '#111111',
  'on-nav': '#ffffff',
  'nav-muted': '#949494',
};

/** Default Dark (the Away kit of Auction Arena): the same black, white and green on dark ground. */
export const DEFAULT_DARK: ThemeTokens = {
  canvas: '#0e0f10',
  card: '#151618',
  surface: '#1b1c1f',
  'surface-2': '#26272b',
  hairline: '#3a3b40',
  'hairline-soft': '#26272b',
  ink: '#f2f2f3',
  charcoal: '#c8c8cc',
  muted: '#9b9ba1',
  emph: '#e4e4e7',
  'on-emph': '#111111',
  'ink-fill': '#050506',
  'ink-fill-2': '#2b2c30',
  'on-ink-fill': '#ffffff',
  'ink-accent': '#4ade80',
  'ink-danger': '#ff6b6b',
  'ink-signal': '#4ade80',
  'ink-signal-danger': '#ff6b6b',
  accent: '#008450',
  'on-accent': '#ffffff',
  'accent-hover': '#009b5e',
  'accent-text': '#4ade80',
  'accent-ink': '#ffffff',
  tint: '#0f2a1d',
  danger: '#d30005',
  'on-danger': '#ffffff',
  'danger-text': '#ff6b6b',
  band: '#18191c',
  'on-band': '#ffffff',
  'band-muted': '#9a9a9c',
  'band-accent': '#4ade80',
  'band-danger': '#ff6b6b',
  'band-signal': '#4ade80',
  'band-signal-danger': '#ff6b6b',
  pitch: '#0d2818',
  'pitch-2': '#12341f',
  'pitch-3': '#1a4a2c',
  'pitch-4': '#2f8f5b',
  'pitch-text': '#7fd0a1',
  primary: '#18191c',
  'on-primary': '#ffffff',
  secondary: '#008450',
  'on-secondary': '#ffffff',
  'secondary-strong': '#008450',
  nav: '#050506',
  'on-nav': '#ffffff',
  'nav-muted': '#9a9a9c',
};

function darker(a: string, b: string) {
  return luminance(a) <= luminance(b) ? a : b;
}

function moreColourful(a: string, b: string) {
  const na = isNeutral(a);
  const nb = isNeutral(b);
  if (na !== nb) return na ? b : a;
  return saturation(a) >= saturation(b) ? a : b;
}

/** Reds are the danger colour; a red kit accent would make success and danger look alike. */
function isRedLike(hex: string) {
  const h = hue(hex);
  return !isNeutral(hex) && saturation(hex) > 0.4 && (h < 22 || h > 335);
}

/** Lighten or darken until the luminance is at most `max` (keeps the hue). */
function capLuminance(hex: string, max: number) {
  let c = hex;
  for (let t = 0.05; luminance(c) > max && t <= 1; t += 0.05) c = mix(hex, '#000000', t);
  return c;
}

/** The first mix of `hex` toward black or white (smallest step first) that passes `ok`, or null. */
function shiftUntil(hex: string, ok: (c: string) => boolean): string | null {
  if (ok(hex)) return hex;
  for (let t = 0.04; t <= 1.0001; t += 0.04) {
    for (const end of ['#000000', WHITE]) {
      const c = mix(hex, end, t);
      if (ok(c)) return c;
    }
  }
  return null;
}

/** Two kit colours of one hue family (or two neutrals) at about the same lightness: a bar in one merges into the other. */
function tooClose(a: string, b: string) {
  const dh = Math.abs(hue(a) - hue(b));
  const sameFamily = isNeutral(a) && isNeutral(b) ? true : !isNeutral(a) && !isNeutral(b) && Math.min(dh, 360 - dh) < 30;
  return sameFamily && contrast(a, b) < 1.5;
}

/**
 * The secondary kit colour's fixed slots, the same for every club and custom theme (see "Kit themes" in
 * globals.css): top bar (nav), calls to action, avatar, tab counts and underline, the footer rule.
 * - on-*: black or white, whichever reads better (so a white, cream or gold secondary gets dark text).
 * - secondary-strong: the secondary shifted until its text reads at 4.5:1 and it shows on the page at 3:1.
 * - nav: the secondary; secondary-strong when the secondary can't carry its text or sits too close to the
 *   primary (then pushed apart from it); the primary only if the bar would still be unreadable.
 */
function secondarySlots(p: string, s: string, canvas: string) {
  const onPrimary = textOn(p);
  const onSecondary = textOn(s);
  const secondaryStrong =
    shiftUntil(s, (c) => contrast(c, onSecondary) >= 4.5 && contrast(c, canvas) >= 3) ?? ensureContrast(s, onSecondary, 4.5);
  let nav = s;
  if (contrast(s, onSecondary) < 4.5 || tooClose(p, s)) {
    nav = secondaryStrong;
    if (tooClose(p, nav)) nav = shiftUntil(nav, (c) => !tooClose(p, c) && contrast(c, textOn(c)) >= 4.5) ?? nav;
  }
  let onNav = textOn(nav);
  if (contrast(nav, onNav) < 4.5) [nav, onNav] = [p, onPrimary];
  return {
    primary: p,
    'on-primary': onPrimary,
    secondary: s,
    'on-secondary': onSecondary,
    'secondary-strong': secondaryStrong,
    nav,
    'on-nav': onNav,
    'nav-muted': ensureContrast(mix(onNav, nav, 0.45), nav, 4.5),
  };
}

/**
 * A complete theme from two kit colours. Light themes (Home kits) keep a white canvas with the kit
 * on the bands, the top bar and the accents. Dark themes (Away kits) put the same roles on a dark
 * canvas tinted with the kit. Every text colour is checked against what it sits on (4.5:1 or more).
 */
export function buildKitTheme(mode: ThemeMode, primary: string, secondary: string): ThemeTokens {
  const p = primary.toLowerCase();
  const s = secondary.toLowerCase();
  const colourful = moreColourful(p, s);
  const other = colourful === p ? s : p;
  const deep = darker(p, s);
  const light = mode === 'light';

  // The page.
  // Dark canvas: tinted with the kit, strongly by a deep kit colour (navy), lightly by a bright one (red).
  const tintFrom = isNeutral(deep) ? colourful : deep;
  const canvas = light ? WHITE : capLuminance(mix('#0b0b0d', tintFrom, luminance(tintFrom) < 0.08 ? 0.14 : 0.07), 0.012);
  const lift = (t: number) => (light ? mix('#f5f5f5', colourful, t) : mix(canvas, WHITE, t));
  const card = light ? WHITE : lift(0.035);
  const surface = light ? lift(0.05) : lift(0.06);
  const surface2 = light ? mix('#e5e5e5', colourful, 0.08) : lift(0.1);
  const hairlineSoft = surface2;
  const hairline = light ? mix('#cacacb', colourful, 0.1) : lift(0.2);

  // Text.
  const inkBase = light ? mix('#101010', deep, 0.15) : mix('#f4f4f5', colourful, 0.04);
  const ink = ensureContrast(inkBase, surface, 12);
  const charcoal = ensureContrast(light ? mix('#39393b', deep, 0.1) : mix('#c8c8cc', colourful, 0.06), surface, 7);
  const muted = ensureContrast(light ? mix('#707072', deep, 0.1) : mix('#9b9ba1', colourful, 0.1), surface2, 4.5);
  const emph = ensureContrast(light ? mix('#2b2b2e', deep, 0.2) : mix('#e4e4e7', colourful, 0.1), canvas, 7);

  // Solid dark fills (top bar, toasts, selected chips): the darker kit colour when it is deep (navy,
  // dark green); a bright one (red, sky blue) only tints near-black, so a toast never reads as a warning.
  const deepFill = luminance(deep) <= 0.08 ? deep : mix('#111111', deep, 0.3);
  let inkFill: string;
  if (light) {
    inkFill = ensureContrast(deepFill, WHITE, 5);
  } else {
    const base = isNeutral(deep) ? mix(canvas, '#000000', 0.55) : luminance(deep) <= 0.08 ? deep : mix('#0b0b0d', deep, 0.3);
    inkFill = capLuminance(base, 0.035);
    if (contrast(inkFill, canvas) < 1.12 && !isNeutral(deep)) inkFill = mix(inkFill, WHITE, 0.12);
    inkFill = ensureContrast(inkFill, WHITE, 7);
  }
  const inkFill2 = mix(inkFill, WHITE, light ? 0.18 : 0.12);

  // Accent: the more colourful kit colour, kept visible against the canvas.
  // A bright kit colour (Dortmund yellow) stays the accent on a white page: fills carry dark text.
  let accent = colourful;
  if (contrast(accent, canvas) < (light ? 1.35 : 2.2) && (!light || isNeutral(accent))) accent = contrast(other, canvas) >= (light ? 1.35 : 2.2) ? other : accent;
  if (contrast(accent, canvas) < (light ? 1.35 : 2.2) && (!light || isNeutral(accent))) accent = ensureContrast(accent, canvas, light ? 1.6 : 2.6);
  const onAccent = textOn(accent);
  const accentHover = luminance(accent) < 0.4 ? mix(accent, WHITE, 0.14) : mix(accent, '#000000', 0.1);
  const tint = mix(canvas, accent, light ? 0.09 : 0.16);
  const accentText = ensureContrast(ensureContrast(accent, light ? tint : surface2, 4.5), light ? surface : surface2, 4.5);
  const accentInk = contrast(accent, BLACK) >= 3 ? BLACK : onAccent;

  // Danger: red, or orange when the kit accent is itself red.
  const redKit = isRedLike(accent) || isRedLike(p);
  const danger = redKit ? (light ? '#c2410c' : '#c2410c') : '#d30005';
  const dangerText = ensureContrast(redKit ? (light ? '#c2410c' : '#fb923c') : light ? '#d30005' : '#ff6b6b', light ? surface : surface2, 4.5);

  // Bands: the primary kit colour on Home themes; on Away themes the first kit colour dark enough
  // to carry white text (or the darker one, deepened).
  let band: string;
  if (light) {
    band = contrast(p, canvas) >= 1.25 ? p : contrast(s, canvas) >= 1.25 ? s : ensureContrast(p, canvas, 1.6);
  } else {
    band = luminance(p) <= 0.18 ? p : luminance(s) <= 0.18 ? s : capLuminance(deep, 0.12);
    if (contrast(band, canvas) < 1.25) band = mix(band, WHITE, 0.1);
  }
  const onBand = textOn(band);
  const bandAccent = readableOn(band, [other === band ? colourful : other, colourful, accent]);
  const bandDanger = readableOn(band, [dangerText, redKit ? '#fb923c' : '#ff6b6b', onBand === WHITE ? '#ffb4b4' : '#7f1d1d']);
  // Deep variants of the band (photo backdrops, the pitch band): shifted away from the band's text colour.
  const away = onBand === WHITE ? '#000000' : WHITE;
  const pitch = mix(band, away, 0.08);
  const pitch2 = mix(pitch, onBand, 0.05);
  const pitch3 = mix(pitch, onBand, 0.1);
  const pitch4 = mix(pitch, accent, 0.55);
  const pitchText = ensureContrast(pitch, light ? surface : surface2, 4.5);
  const bandMuted = ensureContrast(mix(onBand, band, 0.45), band, 4.5);

  // Colours read on the solid fills.
  const inkAccent = readableOn(inkFill, [accent, other, colourful]);
  const inkDanger = readableOn(inkFill, [redKit ? '#fb923c' : '#ff6b6b']);

  return {
    canvas,
    card,
    surface,
    'surface-2': surface2,
    hairline,
    'hairline-soft': hairlineSoft,
    ink,
    charcoal,
    muted,
    emph,
    'on-emph': textOn(emph),
    'ink-fill': inkFill,
    'ink-fill-2': inkFill2,
    'on-ink-fill': textOn(inkFill),
    'ink-accent': inkAccent,
    'ink-danger': inkDanger,
    'ink-signal': inkAccent,
    'ink-signal-danger': inkDanger,
    accent,
    'on-accent': onAccent,
    'accent-hover': accentHover,
    'accent-text': accentText,
    'accent-ink': accentInk,
    tint,
    danger,
    'on-danger': textOn(danger),
    'danger-text': dangerText,
    band,
    'on-band': onBand,
    'band-muted': bandMuted,
    'band-accent': bandAccent,
    'band-danger': bandDanger,
    'band-signal': bandAccent,
    'band-signal-danger': bandDanger,
    pitch,
    'pitch-2': pitch2,
    'pitch-3': pitch3,
    'pitch-4': pitch4,
    'pitch-text': pitchText,
    ...secondarySlots(p, s, canvas),
  };
}
