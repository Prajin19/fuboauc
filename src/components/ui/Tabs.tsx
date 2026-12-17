'use client';

import React from 'react';
import { ScrollStrip } from '@/components/common/ScrollStrip';

export interface TabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  /** A count shown after the label. */
  count?: number;
  /** Small dot: something new in this tab. */
  alert?: boolean;
}

/**
 * Underline tabs in the condensed caption face: the active tab is ink with a green bar that
 * sweeps in; on narrow screens the row scrolls sideways (ScrollStrip).
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
  className = '',
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <ScrollStrip label={label} className={`border-b border-hairline-soft ${className}`} innerClassName="gap-1">
      {items.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={`relative flex items-center gap-2 px-3 sm:px-4 h-11 font-cond text-sm font-semibold uppercase tracking-[0.12em] transition-colors ${
              active ? 'text-ink' : 'text-arena-muted hover:text-ink'
            }`}
          >
            <span>{t.label}</span>
            {typeof t.count === 'number' && (
              <span
                className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center ${
                  active ? 'slot-badge bg-ink text-white' : 'bg-arena-surface text-arena-muted'
                }`}
              >
                {t.count}
              </span>
            )}
            {t.alert && <span className="w-1.5 h-1.5 rounded-full bg-arena-green" />}
            <span
              className={`slot-underline absolute left-2 right-2 -bottom-px h-[3px] bg-arena-green origin-left transition-transform duration-300 ${
                active ? 'scale-x-100' : 'scale-x-0'
              }`}
            />
          </button>
        );
      })}
    </ScrollStrip>
  );
}
