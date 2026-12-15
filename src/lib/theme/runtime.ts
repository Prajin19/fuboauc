/** Applying a theme in the browser, and the copy kept in local storage so the next page paints in it at once. */

import { toChannels } from './color';
import { ThemePreference, parseThemePreference } from './preference';
import { ThemeMode, ThemeTokens, TOKEN_NAMES } from './tokens';

export const THEME_STORAGE_KEY = 'arena-theme';

export interface StoredTheme {
  /** Whose theme this is; another account signing in on this browser does not get it. */
  uid: string | null;
  pref: ThemePreference;
  mode: ThemeMode;
  /** A club or custom theme (sets data-theme-kit on <html>: see "Kit themes" in globals.css). */
  kit?: boolean;
  /** CSS variables to set on <html> ("--c-ink": "17 17 17"); empty for Default Light (the stylesheet's own). */
  vars: Record<string, string>;
}

export function themeVars(tokens: ThemeTokens): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const name of TOKEN_NAMES) vars[`--c-${name}`] = toChannels(tokens[name]);
  return vars;
}

export function applyThemeVars(mode: ThemeMode, vars: Record<string, string>, kit = false) {
  const root = document.documentElement;
  for (const name of TOKEN_NAMES) root.style.removeProperty(`--c-${name}`);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.colorScheme = mode;
  root.setAttribute('data-theme', mode);
  if (kit) root.setAttribute('data-theme-kit', '');
  else root.removeAttribute('data-theme-kit');
}

export function readStoredTheme(): StoredTheme | null {
  try {
    const raw = JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) || 'null');
    const pref = parseThemePreference(raw?.pref);
    if (!pref) return null;
    return {
      uid: typeof raw.uid === 'string' ? raw.uid : null,
      pref,
      mode: raw.mode === 'dark' ? 'dark' : 'light',
      kit: raw.kit === true,
      vars: raw.vars || {},
    };
  } catch {
    return null;
  }
}

export function writeStoredTheme(theme: StoredTheme | null) {
  try {
    if (theme) localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
    else localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Private mode or storage full: the theme still applies for this page.
  }
}

/**
 * Runs in <head> before the page paints: puts the stored theme's variables on <html>, so pages never
 * flash the default colours first. Only "--c-*" names with "r g b" values are accepted.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=JSON.parse(localStorage.getItem('${THEME_STORAGE_KEY}')||'null');if(!t||!t.vars)return;var e=document.documentElement,m=t.mode==='dark'?'dark':'light';for(var k in t.vars){var v=String(t.vars[k]);if(/^--c-[a-z0-9-]+$/.test(k)&&/^\\d{1,3} \\d{1,3} \\d{1,3}$/.test(v))e.style.setProperty(k,v)}e.style.colorScheme=m;e.setAttribute('data-theme',m);if(t.kit===true)e.setAttribute('data-theme-kit','')}catch(_){}})();`;
