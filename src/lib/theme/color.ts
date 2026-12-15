/** Small colour helpers for the theme engine: hex parsing, mixing, WCAG luminance and contrast. */

export type Rgb = [number, number, number];

export const HEX_RE = /^#[0-9a-f]{6}$/i;

export function isHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value);
}

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0')).join('');
}

/** "r g b": the form the CSS variables hold, so Tailwind can add an alpha (rgb(var(--c-x) / 0.5)). */
export function toChannels(hex: string): string {
  return hexToRgb(hex).join(' ');
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

/** Mix `a` toward `b` by `t` (0 keeps a, 1 gives b). */
export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** HSL saturation (0..1): how colourful a colour is, for telling kit colours from black, white and grey. */
export function saturation(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return 0;
  return l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

/** Hue in degrees (0..360). */
export function hue(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}

/** A kit colour counts as neutral (black, white, grey) when it has little colour or sits near either end. */
export function isNeutral(hex: string): boolean {
  const l = luminance(hex);
  return saturation(hex) < 0.15 || l > 0.9 || l < 0.004;
}

export const WHITE = '#ffffff';
export const BLACK = '#111111';

/** White or near-black text, whichever reads better on `bg` (always at least 4.5:1). */
export function textOn(bg: string): string {
  if (contrast(WHITE, bg) >= contrast(BLACK, bg)) {
    return contrast(WHITE, bg) >= 4.5 || contrast(WHITE, bg) >= contrast('#000000', bg) ? WHITE : '#000000';
  }
  return contrast(BLACK, bg) >= 4.5 ? BLACK : '#000000';
}

/**
 * Move `fg` toward black or white, in small steps, until it reaches `target` contrast against `bg`.
 * It goes toward whichever end is further from `bg`, so the result keeps its hue as long as it can.
 */
export function ensureContrast(fg: string, bg: string, target: number): string {
  if (contrast(fg, bg) >= target) return fg;
  const toward = luminance(bg) > 0.18 ? '#000000' : WHITE;
  for (let t = 0.04; t <= 1.0001; t += 0.04) {
    const c = mix(fg, toward, t);
    if (contrast(c, bg) >= target) return c;
  }
  return toward === WHITE ? WHITE : '#000000';
}

/**
 * The first candidate that already reads on `bg` at `target`; otherwise the first one that can be
 * shifted to read while staying colourful; otherwise plain white or near-black.
 */
export function readableOn(bg: string, candidates: string[], target = 4.5): string {
  for (const c of candidates) if (contrast(c, bg) >= target) return c;
  for (const c of candidates) {
    const shifted = ensureContrast(c, bg, target);
    if (saturation(shifted) >= 0.3 && contrast(shifted, bg) >= target) return shifted;
  }
  return textOn(bg);
}
