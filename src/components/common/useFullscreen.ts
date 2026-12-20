'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Classes for the element while it is full screen. They also make it cover the window where the
 * browser cannot take an element full screen (iPhone Safari only does that for videos), above
 * the navbar and the dialogs. !m-0: a parent's space-y margin would push it down the window.
 */
export const FULLSCREEN_FRAME = 'fixed inset-0 z-[200] !m-0 bg-canvas';

export interface FullscreenControl {
  active: boolean;
  toggle: () => void;
}

type Mode = 'off' | 'native' | 'window';

/** Not in every browser's types: only Chromium on phones and tablets can turn the screen. */
type LockableOrientation = { lock?: (orientation: string) => Promise<void> };

/**
 * Full screen for one element (attach `ref` to it): the element covers the window at once (with
 * FULLSCREEN_FRAME), then the browser's Fullscreen API takes it to the whole screen where the
 * browser allows it (iPhone Safari does not). Escape leaves either way.
 * On touch screens the browser is asked to turn to landscape; browsers that cannot just ignore it.
 */
export function useFullscreen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [mode, setMode] = useState<Mode>('off');
  // Whether the viewer still wants full screen: a browser that answers late must not reopen it.
  const wanted = useRef(false);
  const native = useRef(false);

  // The browser enters full screen, or leaves it on its own (Escape, back gesture, the element removed).
  useEffect(() => {
    const onChange = () => {
      const mine = !!document.fullscreenElement && document.fullscreenElement === ref.current;
      if (mine && !wanted.current) {
        document.exitFullscreen().catch(() => {});
      } else if (mine) {
        native.current = true;
        setMode('native');
      } else if (native.current) {
        native.current = false;
        wanted.current = false;
        setMode('off');
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Covering the window: Escape leaves, and the page behind does not scroll.
  useEffect(() => {
    if (mode !== 'window') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      wanted.current = false;
      setMode('off');
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [mode]);

  const enter = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    wanted.current = true;
    // Cover the window at once; the browser's own full screen takes over when it grants it. Some
    // browsers refuse, and some in-app browsers never answer: the window stays covered then.
    setMode('window');
    if (!document.fullscreenEnabled || typeof el.requestFullscreen !== 'function') return;
    el.requestFullscreen({ navigationUI: 'hide' }).then(
      () => {
        if (!wanted.current || !window.matchMedia('(pointer: coarse)').matches) return;
        try {
          (screen.orientation as unknown as LockableOrientation | undefined)?.lock?.('landscape')?.catch(() => {});
        } catch {
          // Turning the screen is a nicety; staying upright is fine.
        }
      },
      () => {}
    );
  }, []);

  const exit = useCallback(() => {
    wanted.current = false;
    if (document.fullscreenElement && document.fullscreenElement === ref.current) {
      document.exitFullscreen().catch(() => {});
    }
    setMode('off');
  }, []);

  const active = mode !== 'off';
  const toggle = useCallback(() => (active ? exit() : enter()), [active, enter, exit]);

  return { ref, active, toggle };
}
