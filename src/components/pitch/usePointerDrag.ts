'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface DragInfo<S> {
  source: S;
  /** Pointer position in the viewport. */
  x: number;
  y: number;
  /** The `data-drop` value of the target under the pointer, if any. */
  over: string | null;
}

/** How far a mouse moves before a press becomes a drag. */
const MOUSE_SLOP = 5;
/** How far a finger may move during the hold before the press counts as a scroll instead. */
const TOUCH_SLOP = 10;
/** How long a finger holds still before a drag starts (shorter presses stay taps and scrolls). */
const TOUCH_HOLD_MS = 250;
/** How close to the top or bottom of the window a drag starts scrolling the page (on a phone the
 * bench sits below the pitch), and the fastest it scrolls per frame. */
const SCROLL_EDGE = 80;
const MAX_SCROLL_STEP = 14;

function dropTargetAt(x: number, y: number): string | null {
  const element = document.elementFromPoint(x, y) as HTMLElement | null;
  return element?.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? null;
}

/**
 * Drag and drop with pointer events, so it works with a mouse and on touch screens (press and hold,
 * then drag). Drop targets are elements with a `data-drop` attribute; `onDrop` gets the dragged
 * source and that attribute's value. After a drag, `wasDrag()` is true for the click that follows,
 * so a drop is not also read as a tap.
 */
export function usePointerDrag<S>(onDrop: (source: S, target: string) => void) {
  const [drag, setDrag] = useState<DragInfo<S> | null>(null);
  const dragRef = useRef<DragInfo<S> | null>(null);
  const pressRef = useRef<{ source: S; x: number; y: number; touch: boolean; timer?: number } | null>(null);
  const justDropped = useRef(false);
  const scrollFrame = useRef<number | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const show = useCallback((next: DragInfo<S> | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  // While the pointer is near the top or bottom edge, scroll the page a little every frame.
  const autoScroll = useCallback(() => {
    scrollFrame.current = null;
    const current = dragRef.current;
    if (!current) return;
    const fromBottom = window.innerHeight - current.y;
    const depth = current.y < SCROLL_EDGE ? current.y - SCROLL_EDGE : fromBottom < SCROLL_EDGE ? SCROLL_EDGE - fromBottom : 0;
    if (!depth) return;
    const before = window.scrollY;
    window.scrollBy(0, Math.round((Math.max(-1, Math.min(1, depth / SCROLL_EDGE))) * MAX_SCROLL_STEP));
    if (window.scrollY === before) return; // already at the top or bottom
    show({ ...current, over: dropTargetAt(current.x, current.y) });
    scrollFrame.current = requestAnimationFrame(autoScroll);
  }, [show]);

  const end = useCallback(() => {
    if (pressRef.current?.timer) window.clearTimeout(pressRef.current.timer);
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    pressRef.current = null;
    if (dragRef.current) {
      show(null);
      document.body.classList.remove('select-none', 'cursor-grabbing');
    }
  }, [show]);

  const begin = useCallback((x: number, y: number) => {
    const press = pressRef.current;
    if (!press) return;
    show({ source: press.source, x, y, over: dropTargetAt(x, y) });
    document.body.classList.add('select-none', 'cursor-grabbing');
    if (press.touch) navigator.vibrate?.(8);
  }, [show]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press) return;
      if (dragRef.current) {
        show({ ...dragRef.current, x: e.clientX, y: e.clientY, over: dropTargetAt(e.clientX, e.clientY) });
      } else {
        const distance = Math.hypot(e.clientX - press.x, e.clientY - press.y);
        if (press.touch) {
          if (distance > TOUCH_SLOP) end(); // the finger is scrolling, not dragging
        } else if (distance > MOUSE_SLOP) {
          begin(e.clientX, e.clientY);
        }
      }
      if (dragRef.current && scrollFrame.current === null) scrollFrame.current = requestAnimationFrame(autoScroll);
    };
    const onUp = (e: PointerEvent) => {
      const current = dragRef.current;
      if (current) {
        const target = dropTargetAt(e.clientX, e.clientY);
        justDropped.current = true;
        window.setTimeout(() => (justDropped.current = false), 0);
        if (target) onDropRef.current(current.source, target);
      }
      end();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
    };
    // While a finger drags, stop the page from scrolling underneath it.
    const onTouchMove = (e: TouchEvent) => {
      if (dragRef.current) e.preventDefault();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', onKey);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('touchmove', onTouchMove);
      end();
    };
  }, [begin, end, autoScroll, show]);

  /** Props for an element that can be dragged as `source`. */
  const dragProps = useCallback(
    (source: S) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const touch = e.pointerType === 'touch';
        pressRef.current = { source, x: e.clientX, y: e.clientY, touch };
        if (touch) {
          pressRef.current.timer = window.setTimeout(() => {
            const press = pressRef.current;
            if (press) begin(press.x, press.y);
          }, TOUCH_HOLD_MS);
        }
      },
      // A long press would otherwise open the browser's menu for the photo.
      onContextMenu: (e: React.MouseEvent) => {
        if (pressRef.current?.touch || dragRef.current) e.preventDefault();
      },
    }),
    [begin]
  );

  return { drag, dragProps, wasDrag: () => justDropped.current };
}
