import React from 'react';

export interface Stat {
  label: React.ReactNode;
  value: React.ReactNode;
  /** Green figure (money, success). */
  accent?: boolean;
}

/**
 * A scoreboard row: big condensed figures over small labels, split by hairlines. On a dark band
 * (`dark`) the rules and labels turn light.
 */
export function StatStrip({ stats, dark = false, className = '' }: { stats: Stat[]; dark?: boolean; className?: string }) {
  return (
    <dl
      className={`grid grid-cols-2 sm:grid-flow-col sm:auto-cols-fr ${
        dark ? 'border-white/10' : 'border-hairline-soft'
      } border-t border-l ${className}`}
    >
      {stats.map((s, i) => (
        <div key={i} className={`px-4 py-3 border-r border-b ${dark ? 'border-white/10' : 'border-hairline-soft'}`}>
          <dt className={`kicker ${dark ? '!text-white/50' : ''}`}>{s.label}</dt>
          <dd
            className={`mt-1 font-display text-3xl leading-none ${
              s.accent ? (dark ? 'text-[#4ade80]' : 'text-arena-green') : dark ? 'text-white' : 'text-ink'
            }`}
          >
            {s.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
