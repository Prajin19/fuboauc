'use client';

import React, { useId } from 'react';

/** Kit colourways in the brand's three colours: [shield, pattern, initials]. */
const COLOURWAYS: Array<[string, string, string]> = [
  ['#111111', '#007d48', '#ffffff'],
  ['#007d48', '#ffffff', '#111111'],
  ['#0d2818', '#2f8f5b', '#ffffff'],
  ['#ffffff', '#111111', '#111111'],
  ['#111111', '#ffffff', '#ffffff'],
  ['#007d48', '#0d2818', '#ffffff'],
];
const PATTERNS = ['stripes', 'hoops', 'halves', 'sash', 'chevron', 'plain'] as const;

function hash(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function crestInitials(name: string) {
  const words = name.replace(/[^A-Za-z0-9\u00C0-\u024F\s]/g, '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

const SHIELD = 'M20 1.5 L37.5 6.5 V23 C37.5 35 30 42.5 20 46.5 C10 42.5 2.5 35 2.5 23 V6.5 Z';

/**
 * A team's crest, drawn from its name: the same name always gets the same shield (one of six kit
 * patterns in one of six black, white and green colourways) with the team's initials.
 */
export function TeamCrest({ name, size = 40, className = '' }: { name: string; size?: number; className?: string }) {
  const clip = useId().replace(/:/g, '');
  const h = hash(name || '?');
  const [base, pattern, ink] = COLOURWAYS[h % COLOURWAYS.length];
  const kind = PATTERNS[Math.floor(h / 7) % PATTERNS.length];
  const initials = crestInitials(name || '?');

  return (
    <svg
      viewBox="0 0 40 48"
      width={size}
      height={size * 1.2}
      className={`shrink-0 ${className}`}
      role="img"
      aria-label={`${name} crest`}
    >
      <defs>
        <clipPath id={clip}>
          <path d={SHIELD} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="40" height="48" fill={base} />
        {kind === 'stripes' && [6, 18, 30].map((x) => <rect key={x} x={x} y="0" width="6" height="48" fill={pattern} />)}
        {kind === 'hoops' && [6, 18, 30].map((y) => <rect key={y} x="0" y={y} width="40" height="5" fill={pattern} />)}
        {kind === 'halves' && <rect x="20" y="0" width="20" height="48" fill={pattern} />}
        {kind === 'sash' && <path d="M-4 10 L10 -2 L46 38 L32 50 Z" fill={pattern} />}
        {kind === 'chevron' && <path d="M0 8 L20 22 L40 8 V16 L20 30 L0 16 Z" fill={pattern} />}
        {/* Name band */}
        <rect x="0" y="27" width="40" height="12" fill={base} opacity={kind === 'plain' ? 0 : 0.92} />
      </g>
      <path d={SHIELD} fill="none" stroke={base === '#ffffff' ? '#111111' : 'rgba(255,255,255,.35)'} strokeWidth="1.25" />
      <text
        x="20"
        y="37"
        textAnchor="middle"
        fill={ink}
        style={{ fontFamily: 'var(--font-bebas), Arial Narrow, sans-serif', fontSize: 12, letterSpacing: 0.5 }}
      >
        {initials}
      </text>
    </svg>
  );
}
