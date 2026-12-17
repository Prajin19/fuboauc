import React from 'react';
import type { Kit } from './team-kits';

const SHIRT = 'M8 2 L3.6 4.2 L0.8 8.6 L4 11 L5.8 9.6 V22.6 H18.2 V9.6 L20 11 L23.2 8.6 L20.4 4.2 L16 2 C15 3.7 13.6 4.6 12 4.6 C10.4 4.6 9 3.7 8 2 Z';

/** A team's shirt in its match kit, with an optional number: the key that ties a team to its players. */
export function KitShirt({
  kit,
  number,
  size = 16,
  className = '',
  title,
}: {
  kit: Kit;
  number?: number | string;
  size?: number;
  className?: string;
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path d={SHIRT} style={{ fill: kit.shirt, stroke: kit.outline }} strokeWidth="1.3" strokeLinejoin="round" />
      {number !== undefined && (
        <text
          x="12"
          y="18.2"
          textAnchor="middle"
          style={{ fill: kit.number, fontFamily: 'var(--font-barlow), Arial Narrow, sans-serif', fontWeight: 700, fontSize: 9.5 }}
        >
          {number}
        </text>
      )}
    </svg>
  );
}
