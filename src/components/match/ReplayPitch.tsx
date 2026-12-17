'use client';

import React, { useMemo } from 'react';
import type { MatchReplay, ReplayEntry } from '@/modules/simulation/replay-types';
import { pitchSpots } from './pitch-layout';

interface ReplayPitchProps {
  replay: Pick<MatchReplay, 'home' | 'away'>;
  entry: ReplayEntry | null;
  celebrating: boolean;
  sentOff: Set<string>;
  /** Playback speed: movements are quicker when it is higher. */
  speed: number;
}

/**
 * The replay pitch, seen from above with home attacking to the right: both elevens as numbered
 * markers that move with the play, and the ball. Theme colours only (pitch band, ink and emphasis
 * fills for the two teams).
 */
export function ReplayPitch({ replay, entry, celebrating, sentOff, speed }: ReplayPitchProps) {
  const spots = useMemo(() => pitchSpots(replay, entry, { celebrating, sentOff }), [replay, entry, celebrating, sentOff]);
  const moveMs = Math.round(900 / Math.max(1, speed));
  const ballMs = Math.round(550 / Math.max(1, speed));
  const ball = entry ? entry.ball : [50, 50];
  const acting = new Set([entry?.player, entry?.other].filter(Boolean) as string[]);

  const marker = (side: 'home' | 'away') =>
    replay[side].players.map((p) => {
      const s = spots[p.id] ?? { x: 50, y: 50 };
      const off = sentOff.has(p.id);
      return (
        <div
          key={p.id}
          title={`${p.name} (${p.position})`}
          className={`absolute flex items-center justify-center rounded-full font-cond font-bold leading-none ring-2 w-[3.6%] aspect-square text-[9px] sm:text-[10px] ${
            side === 'home' ? 'bg-white text-ink ring-white/40' : 'bg-pitch-3 text-white ring-white'
          } ${acting.has(p.id) ? 'z-10' : 'z-[1]'} ${off ? 'opacity-0' : ''}`}
          style={{
            left: `${s.x}%`,
            top: `${s.y}%`,
            transform: `translate(-50%, -50%)${acting.has(p.id) ? ' scale(1.25)' : ''}`,
            transition: `left ${moveMs}ms ease-in-out, top ${moveMs}ms ease-in-out, opacity 400ms`,
          }}
        >
          {p.number}
        </div>
      );
    });

  return (
    <div className="relative w-full aspect-[105/68] bg-pitch overflow-hidden select-none" role="img" aria-label="Match replay pitch">
      {/* Mowing stripes */}
      <div className="absolute inset-0 flex pointer-events-none">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className={`flex-1 ${i % 2 === 0 ? 'bg-white/[0.04]' : ''}`} />
        ))}
      </div>

      {/* Markings, on a 105 x 68 m pitch */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none text-white/35"
        viewBox="0 0 105 68"
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.35"
        aria-hidden="true"
      >
        <rect x="1.5" y="1.5" width="102" height="65" />
        <line x1="52.5" y1="1.5" x2="52.5" y2="66.5" />
        <circle cx="52.5" cy="34" r="9.15" />
        <circle cx="52.5" cy="34" r="0.45" fill="currentColor" />
        {/* Left end */}
        <rect x="1.5" y="13.85" width="16.5" height="40.3" />
        <rect x="1.5" y="24.85" width="5.5" height="18.3" />
        <rect x="0" y="30.34" width="1.5" height="7.32" />
        <circle cx="12.5" cy="34" r="0.45" fill="currentColor" />
        <path d="M 18 26.7 A 9.15 9.15 0 0 1 18 41.3" />
        {/* Right end */}
        <rect x="87" y="13.85" width="16.5" height="40.3" />
        <rect x="98" y="24.85" width="5.5" height="18.3" />
        <rect x="103.5" y="30.34" width="1.5" height="7.32" />
        <circle cx="92.5" cy="34" r="0.45" fill="currentColor" />
        <path d="M 87 26.7 A 9.15 9.15 0 0 0 87 41.3" />
      </svg>

      {marker('home')}
      {marker('away')}

      {/* The ball */}
      <div
        className="absolute z-20 w-[1.6%] aspect-square rounded-full bg-white ring-1 ring-ink/50"
        style={{
          left: `${ball[0]}%`,
          top: `${ball[1]}%`,
          transform: 'translate(-50%, -50%)',
          transition: `left ${ballMs}ms ease-out, top ${ballMs}ms ease-out`,
        }}
      />

      {celebrating && (
        <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
          <span className="font-display text-5xl sm:text-7xl tracking-wide text-white animate-rise">GOAL!</span>
        </div>
      )}
    </div>
  );
}
