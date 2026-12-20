'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchReplay, ReplayEntry, ReplayPlayer, ReplaySide } from '@/modules/simulation/replay-types';
import { pitchSpots } from './pitch-layout';
import type { Kit } from './team-kits';

interface ReplayPitchProps {
  replay: Pick<MatchReplay, 'home' | 'away'>;
  entry: ReplayEntry | null;
  /** Where the ball was before this moment, for the flight of the ball. */
  prevBall: [number, number] | null;
  celebrating: boolean;
  sentOff: Set<string>;
  /** Playback speed: movements are quicker when it is higher. */
  speed: number;
  kits: Record<ReplaySide, Kit>;
}

/** Camera tilt of the pitch (degrees from looking straight down). */
const TILT = 52;
/** Pitch width as a share of the view. */
const PLANE_W = 0.74;
/** A player figure's width, % of the pitch length. */
const FIGURE_W = 3.2;
const BALL_W = 1.4;
/**
 * The stadium is drawn in fixed colours, like the squad pitch (FootballPitch) and the kits: the
 * same in every theme, so a club theme never turns the grass into a kit colour.
 */
const SCENE = {
  stands: '#08090b',
  turf: '#0d2818',
  runoff: '#12341f',
  grass: '#1a4a2c',
  stripe: 'rgba(255,255,255,0.05)',
  crowd: 'rgba(255,255,255,0.14)',
  line: 'rgba(255,255,255,0.55)',
  board: '#08090b',
  boardText: 'rgba(255,255,255,0.7)',
  frame: 'rgba(255,255,255,0.9)',
  net: 'rgba(255,255,255,0.22)',
  shadow: 'rgba(0,0,0,0.45)',
  ball: '#ffffff',
  ballEdge: 'rgba(0,0,0,0.4)',
};
const AERIAL_KINDS = new Set(['CORNER', 'GOAL', 'SAVE', 'SHOT_OFF', 'WOODWORK', 'SHOT_BLOCKED', 'PENALTY_GOAL', 'PENALTY_MISS', 'SHOOTOUT_GOAL', 'SHOOTOUT_MISS']);

const KEYFRAMES = `
@keyframes replay-ball-flight {
  0%, 100% { transform: translate(-50%, -100%) rotateX(${-TILT}deg) translateY(0); }
  45% { transform: translate(-50%, -100%) rotateX(${-TILT}deg) translateY(calc(-1 * var(--peak))); }
}`;

const surname = (name: string) => {
  const parts = name.split(' ');
  return parts.length > 1 ? parts.slice(1).join(' ') : name;
};

/** A player standing on the pitch: shirt with number, shorts and socks in the team's kit. */
function Figure({ kit, number }: { kit: Kit; number: number }) {
  return (
    <svg viewBox="0 0 24 31" className="block w-full h-full overflow-visible" aria-hidden="true">
      <rect x="7" y="25" width="3.6" height="5.5" rx="1" style={{ fill: kit.shirt, stroke: kit.outline }} strokeWidth="0.9" />
      <rect x="13.4" y="25" width="3.6" height="5.5" rx="1" style={{ fill: kit.shirt, stroke: kit.outline }} strokeWidth="0.9" />
      <rect x="5.8" y="20.5" width="12.4" height="5.6" rx="1" style={{ fill: kit.number, stroke: kit.outline }} strokeWidth="0.9" />
      <path
        d="M8 2 L3.6 4.2 L0.8 8.6 L4 11 L5.8 9.6 V22 H18.2 V9.6 L20 11 L23.2 8.6 L20.4 4.2 L16 2 C15 3.7 13.6 4.6 12 4.6 C10.4 4.6 9 3.7 8 2 Z"
        style={{ fill: kit.shirt, stroke: kit.outline }}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <text
        x="12"
        y="17"
        textAnchor="middle"
        style={{ fill: kit.number, fontFamily: 'var(--font-barlow), Arial Narrow, sans-serif', fontWeight: 800, fontSize: 9 }}
      >
        {number}
      </text>
    </svg>
  );
}

/**
 * The replay pitch in 3D, seen from a raised broadcast camera on the near touchline: home attacks
 * to the right. Each player stands on the turf in his team's kit, the camera follows the ball
 * along the pitch, and the ball flies on crosses and shots. Plain CSS 3D (no WebGL).
 */
export function ReplayPitch({ replay, entry, prevBall, celebrating, sentOff, speed, kits }: ReplayPitchProps) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const spots = useMemo(() => pitchSpots(replay, entry, { celebrating, sentOff }), [replay, entry, celebrating, sentOff]);
  const moveMs = Math.round(900 / Math.max(1, speed));
  const ballMs = Math.round(600 / Math.max(1, speed));
  const ball: [number, number] = entry ? entry.ball : [50, 50];
  const acting = new Set([entry?.player, entry?.other].filter(Boolean) as string[]);
  const pan = -(ball[0] - 50) * 0.1;
  // Name tags grow with the pitch (full screen), from 9-10px at the page's size to 16px.
  const tagPx = Math.round(Math.max(9, Math.min(16, width * 0.0115)));

  // Height of the ball's flight: longer and aerial balls go higher.
  const planePx = width * PLANE_W;
  const from = prevBall ?? ball;
  const dist = Math.hypot((ball[0] - from[0]) * 1.05, (ball[1] - from[1]) * 0.68);
  const aerial = !!entry && AERIAL_KINDS.has(entry.kind);
  const peak = Math.min(planePx * 0.09, (dist / 100) * planePx * (aerial ? 0.28 : 0.1));

  const figure = (side: ReplaySide, p: ReplayPlayer) => {
    const s = spots[p.id] ?? { x: 50, y: 50 };
    const off = sentOff.has(p.id);
    const on = acting.has(p.id);
    const kit = kits[side];
    const move = `left ${moveMs}ms ease-in-out, top ${moveMs}ms ease-in-out, opacity 400ms`;
    return (
      <React.Fragment key={p.id}>
        <div
          className="absolute rounded-full"
          style={{
            background: SCENE.shadow,
            left: `${s.x}%`,
            top: `${s.y}%`,
            width: `${FIGURE_W * 1.1}%`,
            aspectRatio: '2.4 / 1',
            transform: 'translate(-50%, -50%)',
            transition: move,
            opacity: off ? 0 : 1,
          }}
        />
        <div
          title={`${p.name} (${p.position})`}
          className="absolute"
          style={{
            left: `${s.x}%`,
            top: `${s.y}%`,
            width: `${FIGURE_W}%`,
            aspectRatio: '24 / 31',
            transformOrigin: '50% 100%',
            transform: `translate(-50%, -100%) rotateX(${-TILT}deg)${on ? ' scale(1.25)' : ''}`,
            transition: `${move}, transform 300ms ease-out`,
            opacity: off ? 0 : 1,
          }}
        >
          <Figure kit={kit} number={p.number} />
          {on && !off && (
            <span
              className="absolute left-1/2 bottom-full mb-0.5 -translate-x-1/2 whitespace-nowrap rounded-sm px-1 font-cond font-bold leading-tight"
              style={{ background: kit.shirt, color: kit.number, boxShadow: `0 0 0 1px ${kit.outline}`, fontSize: tagPx }}
            >
              {surname(p.name)}
            </span>
          )}
        </div>
      </React.Fragment>
    );
  };

  const scorer = celebrating && entry?.side ? entry.side : null;

  return (
    <div
      ref={box}
      className="relative w-full aspect-[16/9] overflow-hidden select-none"
      // Camera placement chosen so the whole pitch stays in frame (near touchline at about 95% of the
      // height, far one at about 21%) while the near side is still about 1.5x the far side.
      style={{ perspective: `${Math.round(width)}px`, perspectiveOrigin: '50% 0%', background: SCENE.turf }}
      role="img"
      aria-label={`Match replay pitch: ${replay.home.name} attack to the right, ${replay.away.name} to the left`}
    >
      <style>{KEYFRAMES}</style>
      {/* Stands behind the far touchline */}
      <div
        className="absolute inset-x-0 top-0 h-[30%]"
        style={{
          background: `linear-gradient(to bottom, ${SCENE.stands} 0%, ${SCENE.stands} 55%, ${SCENE.turf} 100%)`,
        }}
      />
      <div
        className="absolute inset-x-0 top-0 h-[22%] opacity-60"
        style={{ backgroundImage: `radial-gradient(${SCENE.crowd} 1px, transparent 1.4px)`, backgroundSize: '7px 6px' }}
      />

      {/* The pitch */}
      <div
        className="absolute left-1/2 top-[51%]"
        style={{
          width: `${PLANE_W * 100}%`,
          aspectRatio: '105 / 68',
          transformStyle: 'preserve-3d',
          transform: `translate(-50%, -50%) translateX(${pan}%) rotateX(${TILT}deg)`,
          transition: `transform ${Math.round(1400 / Math.max(1, speed))}ms ease-out`,
        }}
      >
        {/* Turf: run-off, mowing stripes, markings */}
        <div className="absolute -inset-[3%]" style={{ background: SCENE.runoff }} />
        <div className="absolute inset-0 flex" style={{ background: SCENE.grass }}>
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="flex-1" style={{ background: i % 2 === 0 ? SCENE.stripe : undefined }} />
          ))}
        </div>
        <svg
          className="absolute inset-0 w-full h-full"
          style={{ color: SCENE.line }}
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
          <rect x="1.5" y="13.85" width="16.5" height="40.3" />
          <rect x="1.5" y="24.85" width="5.5" height="18.3" />
          <circle cx="12.5" cy="34" r="0.45" fill="currentColor" />
          <path d="M 18 26.7 A 9.15 9.15 0 0 1 18 41.3" />
          <rect x="87" y="13.85" width="16.5" height="40.3" />
          <rect x="98" y="24.85" width="5.5" height="18.3" />
          <circle cx="92.5" cy="34" r="0.45" fill="currentColor" />
          <path d="M 87 26.7 A 9.15 9.15 0 0 0 87 41.3" />
        </svg>

        {/* Advertising board along the far touchline */}
        <div
          className="absolute left-[2%] right-[2%] bottom-full flex items-center justify-around overflow-hidden font-display tracking-[0.3em]"
          style={{ background: SCENE.board, color: SCENE.boardText, height: '3.2%', marginBottom: '1.2%', transformOrigin: '50% 100%', transform: 'rotateX(-90deg)', fontSize: Math.max(7, planePx * 0.016) }}
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <span key={i}>AUCTION ARENA</span>
          ))}
        </div>

        {/* Goals: frames standing on each goal line, nets behind */}
        {(['left', 'right'] as const).map((end) => (
          <div
            key={end}
            className="absolute border-y-2"
            style={{
              // Scaled up with the figures, which are drawn larger than life to stay readable.
              ...(end === 'left' ? { left: '1.5%', borderRightWidth: 2 } : { right: '1.5%', borderLeftWidth: 2 }),
              top: '41%',
              height: '18%',
              width: '5.4%',
              transformOrigin: end === 'left' ? '0% 50%' : '100% 50%',
              transform: `rotateY(${end === 'left' ? -90 : 90}deg)`,
              borderColor: SCENE.frame,
              backgroundImage:
                `repeating-linear-gradient(0deg, ${SCENE.net} 0 1px, transparent 1px 5px), repeating-linear-gradient(90deg, ${SCENE.net} 0 1px, transparent 1px 5px)`,
            }}
          />
        ))}

        {replay.home.players.map((p) => figure('home', p))}
        {replay.away.players.map((p) => figure('away', p))}

        {/* The ball: its shadow on the turf, and the ball in flight */}
        <div
          className="absolute rounded-full"
          style={{
            background: SCENE.shadow,
            left: `${ball[0]}%`,
            top: `${ball[1]}%`,
            width: `${BALL_W}%`,
            aspectRatio: '2 / 1',
            transform: 'translate(-50%, -50%)',
            transition: `left ${ballMs}ms ease-out, top ${ballMs}ms ease-out`,
          }}
        />
        <div
          className="absolute"
          style={{ left: `${ball[0]}%`, top: `${ball[1]}%`, width: 0, height: 0, transition: `left ${ballMs}ms ease-out, top ${ballMs}ms ease-out`, transformStyle: 'preserve-3d' }}
        >
          <div
            key={entry ? `${entry.t}-${entry.kind}` : 'start'}
            className="absolute rounded-full"
            style={
              {
                background: SCENE.ball,
                boxShadow: `0 0 0 1px ${SCENE.ballEdge}`,
                width: planePx * (BALL_W / 100),
                height: planePx * (BALL_W / 100),
                transformOrigin: '50% 100%',
                transform: `translate(-50%, -100%) rotateX(${-TILT}deg)`,
                animation: peak > 2 ? `replay-ball-flight ${ballMs}ms ease-out` : undefined,
                '--peak': `${peak}px`,
              } as React.CSSProperties
            }
          />
        </div>
      </div>

      {scorer && (
        <div className="absolute inset-x-0 top-[38%] z-30 flex justify-center pointer-events-none">
          <div
            className="px-5 py-1.5 font-display text-4xl sm:text-6xl tracking-wide animate-rise"
            style={{ background: kits[scorer].shirt, color: kits[scorer].number, boxShadow: `0 0 0 2px ${kits[scorer].outline}` }}
          >
            GOAL! {replay[scorer].name}
          </div>
        </div>
      )}
    </div>
  );
}
