'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from '@/components/icons';

interface ScrollStripProps {
  children: React.ReactNode;
  /** Classes for the outer box (borders, padding, margins). */
  className?: string;
  /** Classes for the scrolling row (gaps, alignment). */
  innerClassName?: string;
  /** Accessible name for the row. */
  label?: string;
}

/**
 * A horizontal row of tabs or chips that scrolls sideways without a scrollbar. The edges fade and
 * an arrow button appears on a side only while there is more to see there; a tapped item that is
 * partly hidden scrolls fully into view.
 */
export function ScrollStrip({ children, className = '', innerClassName = '', label }: ScrollStripProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    setCanLeft(row.scrollLeft > 1);
    setCanRight(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
  }, []);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    Array.from(row.children).forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [measure, children]);

  const scrollByPage = (direction: 1 | -1) => {
    const row = rowRef.current;
    if (row) row.scrollBy({ left: direction * row.clientWidth * 0.75, behavior: 'smooth' });
  };

  // Bring a partly hidden item fully into view when it is picked.
  const revealPicked = (e: React.MouseEvent) => {
    const row = rowRef.current;
    const item = (e.target as HTMLElement).closest('button, a') as HTMLElement | null;
    if (!row || !item || !row.contains(item)) return;
    const rowBox = row.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    const margin = 40;
    if (itemBox.left < rowBox.left + margin) {
      row.scrollBy({ left: itemBox.left - rowBox.left - margin, behavior: 'smooth' });
    } else if (itemBox.right > rowBox.right - margin) {
      row.scrollBy({ left: itemBox.right - rowBox.right + margin, behavior: 'smooth' });
    }
  };

  const fade = 28;
  const mask =
    canLeft || canRight
      ? `linear-gradient(to right, ${canLeft ? 'transparent' : '#000'} 0, #000 ${canLeft ? fade : 0}px, #000 calc(100% - ${
          canRight ? fade : 0
        }px), ${canRight ? 'transparent' : '#000'} 100%)`
      : undefined;

  const arrow =
    'absolute top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-canvas border border-hairline text-ink flex items-center justify-center hover:bg-arena-surface transition-opacity';

  return (
    <div className={`relative ${className}`}>
      <div
        ref={rowRef}
        role={label ? 'group' : undefined}
        aria-label={label}
        onScroll={measure}
        onClickCapture={revealPicked}
        className={`flex items-center overflow-x-auto no-scrollbar scroll-smooth whitespace-nowrap [&>*]:flex-none ${innerClassName}`}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
      >
        {children}
      </div>
      {canLeft && (
        <button type="button" onClick={() => scrollByPage(-1)} className={`${arrow} left-0`} aria-label="Scroll left" tabIndex={-1}>
          <ChevronRight className="w-4 h-4 rotate-180" />
        </button>
      )}
      {canRight && (
        <button type="button" onClick={() => scrollByPage(1)} className={`${arrow} right-0`} aria-label="Scroll right" tabIndex={-1}>
          <ChevronRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
