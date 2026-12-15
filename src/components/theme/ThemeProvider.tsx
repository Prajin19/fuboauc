'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { DEFAULT_PREFERENCE, ThemePreference, resolveTheme } from '@/lib/theme/preference';
import { ThemeMode } from '@/lib/theme/tokens';
import { StoredTheme, applyThemeVars, readStoredTheme, themeVars, writeStoredTheme } from '@/lib/theme/runtime';

/** saved: on the account; local: on this browser only (account sync not available on this server). */
export type ThemeSyncState = 'idle' | 'saving' | 'saved' | 'local' | 'error';

interface ThemeContextValue {
  preference: ThemePreference;
  mode: ThemeMode;
  signedIn: boolean;
  sync: ThemeSyncState;
  setPreference: (pref: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const AUTH_PAGES = ['/login', '/register'];

/** Puts a theme on the page and remembers it in this browser for the next page load. */
function show(pref: ThemePreference, uid: string | null) {
  const { mode, tokens } = resolveTheme(pref);
  const isDefaultLight = pref.kind === 'default' && pref.mode === 'light';
  const vars = isDefaultLight ? {} : themeVars(tokens);
  const kit = pref.kind !== 'default';
  applyThemeVars(mode, vars, kit);
  const stored: StoredTheme = { uid, pref, mode, kit, vars };
  writeStoredTheme(stored);
  return mode;
}

function reset() {
  applyThemeVars('light', {});
  writeStoredTheme(null);
}

/**
 * Each signed-in user's own theme, saved on their account. The browser keeps a copy so pages paint in
 * it straight away (see THEME_BOOT_SCRIPT); the account copy wins when they differ. Signing out puts
 * the site back to Default Light.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [preference, setPref] = useState<ThemePreference>(DEFAULT_PREFERENCE);
  const [mode, setMode] = useState<ThemeMode>('light');
  const [account, setAccount] = useState<'unknown' | 'user' | 'guest'>('unknown');
  const [sync, setSync] = useState<ThemeSyncState>('idle');
  const userId = useRef<string | null>(null);
  const saveSeq = useRef(0);

  const adopt = useCallback((pref: ThemePreference, uid: string | null) => {
    setMode(show(pref, uid));
    setPref(pref);
  }, []);

  const dropToDefault = useCallback(() => {
    reset();
    setPref(DEFAULT_PREFERENCE);
    setMode('light');
  }, []);

  const loadFromAccount = useCallback(async () => {
    let res: Response;
    try {
      res = await fetch('/api/users/theme', { cache: 'no-store' });
    } catch {
      return; // offline: keep what is showing
    }
    const stored = readStoredTheme();
    if (res.status === 401) {
      userId.current = null;
      setAccount('guest');
      if (stored) dropToDefault();
      return;
    }
    const data = await res.json().catch(() => null);
    const uid: string | null = typeof data?.userId === 'string' ? data.userId : null;
    if (!uid) return;
    userId.current = uid;
    setAccount('user');

    // Account sync unavailable (503): keep this user's local copy, but never another user's.
    if (!res.ok) {
      if (stored && stored.uid && stored.uid !== uid) dropToDefault();
      else if (stored) {
        adopt(stored.pref, uid);
        setSync('local');
      }
      return;
    }

    if (data.theme) {
      adopt(data.theme as ThemePreference, uid);
    } else if (stored && stored.uid === uid) {
      // Chosen on this browser while sync was unavailable: keep it and copy it to the account.
      adopt(stored.pref, uid);
      fetch('/api/users/theme', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: stored.pref }),
      }).catch(() => {});
    } else if (stored) {
      dropToDefault();
    }
  }, [adopt, dropToDefault]);

  // On first load, after signing in (leaving a guest state) and on the sign-in pages (after signing out).
  useEffect(() => {
    const stored = readStoredTheme();
    if (stored && account === 'unknown') {
      setPref(stored.pref);
      setMode(stored.mode);
    }
    if (account !== 'user' || AUTH_PAGES.includes(pathname)) loadFromAccount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const setPreference = useCallback(
    async (pref: ThemePreference) => {
      adopt(pref, userId.current);
      const seq = ++saveSeq.current;
      if (!userId.current) {
        setSync('local');
        return;
      }
      setSync('saving');
      let next: ThemeSyncState = 'error';
      try {
        const res = await fetch('/api/users/theme', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ theme: pref }),
        });
        next = res.ok ? 'saved' : res.status === 503 ? 'local' : 'error';
      } catch {
        next = 'error';
      }
      if (seq === saveSeq.current) setSync(next);
    },
    [adopt]
  );

  const value: ThemeContextValue = { preference, mode, signedIn: account === 'user', sync, setPreference };
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

