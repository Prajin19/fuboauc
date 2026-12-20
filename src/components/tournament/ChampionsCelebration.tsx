'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Ball, Close, Retry } from '@/components/icons';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { KitShirt } from '@/components/match/KitShirt';
import { contrast, firstChoiceKit } from '@/components/match/team-kits';
import type { MatchDetailItem, TopPerformerItem } from '@/modules/tournament/types';

export interface ChampionsCelebrationProps {
  championName: string;
  championId?: string | null;
  /** The room's name, shown above the trophy. */
  competition?: string | null;
  matches: MatchDetailItem[];
  topScorers: TopPerformerItem[];
  onClose: () => void;
}

/**
 * The stadium keeps its own colours in every theme, like the match replay: a night sky, floodlights
 * and gold. The champion's kit colours come from the same kits the replay uses.
 */
const SCENE = {
  night: '#08090b',
  crowd: '#111419',
  crowdHead: '#1f242b',
  grass: '#1a4a2c',
  board: '#050607',
  gold: '#f5c400',
  white: '#ffffff',
  muted: 'rgba(255,255,255,0.7)',
  faint: 'rgba(255,255,255,0.1)',
};
const RESULT_COLOUR = { W: SCENE.gold, D: '#9aa0a6', L: '#ef5350' } as const;
const ROAD_SHOWN = 6;

const KEYFRAMES = `
@keyframes cc-lights { 0% { opacity: 0 } 18% { opacity: .75 } 28% { opacity: .1 } 42% { opacity: 1 } 100% { opacity: 1 } }
@keyframes cc-beam { from { transform: rotate(calc(var(--base) - 7deg)) } to { transform: rotate(calc(var(--base) + 7deg)) } }
@keyframes cc-flash { 0%, 100% { opacity: 0; transform: scale(.4) } 3% { opacity: 1; transform: scale(1) } 9% { opacity: 0; transform: scale(.6) } }
@keyframes cc-jump { from { transform: translateY(0) } to { transform: translateY(-5px) } }
@keyframes cc-wave { 0%, 100% { transform: skewY(0deg) scaleX(1) } 50% { transform: skewY(-10deg) scaleX(.84) } }
@keyframes cc-ball-x { from { transform: translateX(0) } to { transform: translateX(var(--bx)) } }
@keyframes cc-ball-y { 0% { transform: translateY(0) scale(1) rotate(0deg); opacity: 1 } 92% { opacity: 1 } 100% { transform: translateY(var(--by)) scale(.45) rotate(800deg); opacity: 0 } }
@keyframes cc-impact { 0% { transform: translate(-50%, -50%) scale(0); opacity: 0 } 12% { opacity: 1 } 100% { transform: translate(-50%, -50%) scale(1); opacity: 0 } }
@keyframes cc-cannon {
  0% { transform: translate(0, 0) rotate(0deg); opacity: 0; animation-timing-function: cubic-bezier(.1, .75, .35, 1) }
  3% { opacity: 1 }
  38% { transform: translate(calc(var(--x) * .65), var(--y)) rotate(260deg); animation-timing-function: cubic-bezier(.45, 0, .9, .6) }
  100% { transform: translate(var(--x), calc(var(--y) + 80vh)) rotate(760deg); opacity: 0 }
}
@keyframes cc-fall { from { transform: translate3d(0, 0, 0) } to { transform: translate3d(var(--drift), 115vh, 0) } }
@keyframes cc-sway { from { transform: translateX(-14px) } to { transform: translateX(14px) } }
@keyframes cc-spin { from { transform: rotateX(0deg) rotateY(0deg) rotateZ(0deg) } to { transform: rotateX(var(--sx)) rotateY(360deg) rotateZ(var(--sz)) } }
@keyframes cc-burst {
  0% { transform: rotate(var(--a)) translateX(0) scaleX(1.8); opacity: 0 }
  4% { opacity: 1 }
  40% { opacity: .95 }
  58%, 100% { transform: rotate(var(--a)) translateX(var(--r)) scaleX(.35); opacity: 0 }
}
@keyframes cc-core { 0%, 100% { opacity: 0; transform: translate(-50%, -50%) scale(.2) } 4% { opacity: 1; transform: translate(-50%, -50%) scale(1) } 18% { opacity: 0; transform: translate(-50%, -50%) scale(1.7) } }
@keyframes cc-drop { 0% { opacity: 0; transform: translateY(-60px) scale(1.4) } 60% { opacity: 1; transform: translateY(6px) scale(.98) } 100% { opacity: 1; transform: none } }
@keyframes cc-lift { 0% { opacity: 0; transform: translateY(70px) scale(.7) } 70% { opacity: 1; transform: translateY(-10px) scale(1.04) } 100% { opacity: 1; transform: none } }
@keyframes cc-hover { from { transform: translateY(0) } to { transform: translateY(-7px) } }
@keyframes cc-twinkle { 0%, 100% { opacity: 0; transform: scale(.3) rotate(0deg) } 50% { opacity: 1; transform: scale(1) rotate(45deg) } }
@keyframes cc-glow { from { opacity: .5; transform: translate(-50%, -50%) scale(.94) } to { opacity: .9; transform: translate(-50%, -50%) scale(1.06) } }
@keyframes cc-rise { from { opacity: 0; transform: translateY(16px) } to { opacity: 1; transform: none } }
@keyframes cc-marquee { from { transform: translateX(0) } to { transform: translateX(-50%) } }
`;

/** Small seeded generator: the same celebration for the same champion. */
function lcg(seed: number) {
  let s = seed || 1;
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
const seedOf = (text: string) => Array.from(text).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

/** Reduced motion: a still scene (trophy, names, results), no confetti, fireworks or flashes. */
function usePrefersReducedMotion() {
  // Only rendered in the browser (it opens on a click or a socket event), so read it at once.
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return reduced;
}

type Result = 'W' | 'D' | 'L';
interface RoadMatch {
  id: string;
  stage: string;
  opponent: string;
  scored: number;
  conceded: number;
  pens: [number, number] | null;
  result: Result;
}

function stageLabel(stage: string, round: number) {
  if (stage === 'LEAGUE') return `Matchday ${round}`;
  const s = stage.replace(/^PLAYOFF_/, '');
  if (s === 'FINAL') return 'Final';
  if (s === 'SEMI_FINAL') return 'Semi-final';
  if (s === 'QUARTER_FINAL') return 'Quarter-final';
  const roundOf = /^ROUND_OF_(\d+)$/.exec(s);
  if (roundOf) return `Round of ${roundOf[1]}`;
  const words = s.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The champion's played matches, in order, from the champion's side. */
function roadToGlory(matches: MatchDetailItem[], championId: string | null | undefined, championName: string): RoadMatch[] {
  const isChampion = (id: string, name: string) => (championId ? id === championId : name === championName);
  return matches
    .filter((m) => m.status === 'SIMULATED' && (isChampion(m.homeTeamId, m.homeTeamName) || isChampion(m.awayTeamId, m.awayTeamName)))
    .sort((a, b) => a.roundNumber - b.roundNumber || a.matchOrder - b.matchOrder)
    .map((m) => {
      const home = isChampion(m.homeTeamId, m.homeTeamName);
      const scored = home ? m.homeScore : m.awayScore;
      const conceded = home ? m.awayScore : m.homeScore;
      const hasPens = m.homePenaltyScore != null && m.awayPenaltyScore != null;
      const pens: [number, number] | null = hasPens
        ? home
          ? [m.homePenaltyScore!, m.awayPenaltyScore!]
          : [m.awayPenaltyScore!, m.homePenaltyScore!]
        : null;
      let result: Result;
      if (m.winnerTeamId) result = m.winnerTeamId === (home ? m.homeTeamId : m.awayTeamId) ? 'W' : 'L';
      else if (pens) result = pens[0] > pens[1] ? 'W' : 'L';
      else result = scored > conceded ? 'W' : scored < conceded ? 'L' : 'D';
      return {
        id: m.id,
        stage: stageLabel(m.stage, m.roundNumber),
        opponent: home ? m.awayTeamName : m.homeTeamName,
        scored,
        conceded,
        pens,
        result,
      };
    });
}

/** The trophy: a gold cup on a black plinth, with a shine that sweeps across the bowl. */
function Trophy({ shine }: { shine: boolean }) {
  const uid = useId().replace(/:/g, '');
  const bowl = 'M26 16 H94 V36 C94 66 80 86 60 90 C40 86 26 66 26 36 Z';
  return (
    <svg viewBox="0 0 120 150" className="w-full h-full overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${uid}-gold`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#7a5600" />
          <stop offset=".28" stopColor="#f5c400" />
          <stop offset=".46" stopColor="#fff1a6" />
          <stop offset=".62" stopColor="#f5c400" />
          <stop offset="1" stopColor="#9a6c00" />
        </linearGradient>
        <linearGradient id={`${uid}-shine`} x1="0" x2="1" y1="0" y2="0">
          <stop offset=".35" stopColor="#ffffff" stopOpacity="0" />
          <stop offset=".5" stopColor="#ffffff" stopOpacity=".85" />
          <stop offset=".65" stopColor="#ffffff" stopOpacity="0" />
          {shine ? (
            <animateTransform
              attributeName="gradientTransform"
              type="translate"
              values="-1 0; 1.2 0; 1.2 0"
              keyTimes="0; .45; 1"
              dur="3.2s"
              begin="2.4s"
              repeatCount="indefinite"
            />
          ) : null}
        </linearGradient>
      </defs>
      <path d="M30 26 C8 26 6 58 34 66" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="7" strokeLinecap="round" />
      <path d="M90 26 C112 26 114 58 86 66" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="7" strokeLinecap="round" />
      <path d={bowl} fill={`url(#${uid}-gold)`} />
      <ellipse cx="60" cy="16" rx="34" ry="5" fill="#fff1a6" />
      <ellipse cx="60" cy="16" rx="29" ry="2.8" fill="#9a6c00" />
      <path d="M60 36 l4.1 8.3 9.2 1.3 -6.6 6.5 1.6 9.1 L60 56.9 l-8.2 4.3 1.6 -9.1 -6.6 -6.5 9.2 -1.3 Z" fill="#fff6c9" opacity=".9" />
      <path d="M54 90 H66 L64 110 H56 Z" fill={`url(#${uid}-gold)`} />
      <ellipse cx="60" cy="100" rx="9" ry="3.2" fill="#fff1a6" />
      <path d="M40 110 H80 L86 124 H34 Z" fill={`url(#${uid}-gold)`} />
      <rect x="30" y="124" width="60" height="24" rx="2" fill="#1b1b1d" />
      <rect x="30" y="124" width="60" height="3" fill="#f5c400" />
      <rect x="44" y="131" width="32" height="10" rx="1" fill={`url(#${uid}-gold)`} />
      <path d={bowl} fill={`url(#${uid}-shine)`} />
    </svg>
  );
}

/** A four-point sparkle. */
function Sparkle({ colour }: { colour: string }) {
  return (
    <svg viewBox="0 0 12 12" className="w-full h-full" aria-hidden="true">
      <path d="M6 0 L7.3 4.7 L12 6 L7.3 7.3 L6 12 L4.7 7.3 L0 6 L4.7 4.7 Z" fill={colour} />
    </svg>
  );
}

const SPARKLES = [
  { left: '-14%', top: '18%', size: 18, delay: 1.9 },
  { left: '104%', top: '10%', size: 14, delay: 2.3 },
  { left: '-22%', top: '58%', size: 12, delay: 2.7 },
  { left: '108%', top: '52%', size: 20, delay: 2.1 },
  { left: '16%', top: '-12%', size: 11, delay: 2.5 },
  { left: '78%', top: '-8%', size: 15, delay: 2.9 },
];
const FIREWORKS = [
  { left: 16, top: 16, radius: 80, delay: 1.3 },
  { left: 82, top: 12, radius: 95, delay: 1.9 },
  { left: 50, top: 6, radius: 70, delay: 2.5 },
  { left: 30, top: 30, radius: 60, delay: 3.1 },
  { left: 70, top: 28, radius: 75, delay: 3.7 },
];

/**
 * The champions' celebration, over the whole window: a night stadium with floodlights, a jumping
 * crowd waving flags in the champion's colours and camera flashes. A ball flies in and bursts into
 * confetti cannons, the trophy is lifted while fireworks go off and ticker tape falls, then the
 * champion's road to the title and season numbers. "Celebrate again" plays it from the start.
 */
export function ChampionsCelebration({ championName, championId, competition, matches, topScorers, onClose }: ChampionsCelebrationProps) {
  const reduced = usePrefersReducedMotion();
  const [run, setRun] = useState(0);
  const primary = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const kit = useMemo(() => firstChoiceKit(championName), [championName]);
  // Confetti, flags and fireworks in the champion's colours plus gold and white; colours too dark
  // to see against the night sky are left out.
  const palette = useMemo(() => {
    const colours = Array.from(new Set([kit.shirt, SCENE.gold, kit.number, SCENE.white]));
    return colours.filter((c) => contrast(c, SCENE.night) >= 2);
  }, [kit]);
  const marqueeColour = contrast(kit.shirt, SCENE.board) >= 3 ? kit.shirt : SCENE.white;

  const road = useMemo(() => roadToGlory(matches, championId, championName), [matches, championId, championName]);
  const shownRoad = road.slice(-ROAD_SHOWN);
  const totals = {
    played: road.length,
    won: road.filter((m) => m.result === 'W').length,
    scored: road.reduce((n, m) => n + m.scored, 0),
    conceded: road.reduce((n, m) => n + m.conceded, 0),
  };
  const ownScorer = topScorers.find((s) => (championId ? s.teamId === championId : s.teamName === championName));
  const goldenBoot = !!ownScorer && topScorers[0]?.playerId === ownScorer.playerId;

  // Random but stable pieces for this champion.
  const pieces = useMemo(() => {
    const rnd = lcg(seedOf(championName));
    const colour = (i: number) => palette[i % palette.length];
    const confetti = Array.from({ length: 70 }, (_, i) => ({
      left: rnd() * 100,
      w: 5 + rnd() * 6,
      h: 9 + rnd() * 10,
      round: rnd() < 0.2,
      colour: colour(i),
      fall: 4.5 + rnd() * 4,
      delay: 1.3 + rnd() * 5,
      drift: (rnd() - 0.5) * 30,
      sway: 1.1 + rnd() * 1.3,
      spin: 0.9 + rnd() * 1.8,
      sx: 360 + rnd() * 720,
      sz: rnd() * 360,
    }));
    const cannon = (side: 1 | -1) =>
      Array.from({ length: 26 }, (_, i) => ({
        x: side * (8 + rnd() * 34),
        y: -(52 + rnd() * 30),
        w: 5 + rnd() * 6,
        h: 8 + rnd() * 9,
        colour: colour(i + (side > 0 ? 0 : 1)),
        dur: 2.6 + rnd(),
        delay: 1.1 + rnd() * 0.15,
      }));
    const flashes = Array.from({ length: 30 }, () => ({
      left: rnd() * 100,
      top: 15 + rnd() * 70,
      size: 3 + rnd() * 2.5,
      dur: 2.4 + rnd() * 2.8,
      delay: rnd() * 4,
    }));
    return { confetti, left: cannon(1), right: cannon(-1), flashes };
  }, [championName, palette]);

  // Opens over everything: page scroll stops, Escape closes, focus moves in and comes back after.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    primary.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  /** An entrance animation, or none with reduced motion (everything is simply there). */
  const enter = (name: string, duration: number, delay: number, easing = 'cubic-bezier(.2,.8,.3,1)'): React.CSSProperties =>
    reduced ? {} : { animation: `${name} ${duration}s ${easing} ${delay}s both` };

  const letters = 'CHAMPIONS'.split('');
  const marqueeItems = Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 'Champions' : championName));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="champions-title"
      // !m-0: a parent's space-x/space-y margin would shift the fixed layer off the window's edge.
      // overflow-clip, not hidden: beams and confetti reach past the window, and a hidden overflow
      // can still be scrolled by focus or scrollIntoView, which shifted the whole stadium.
      className="fixed inset-0 z-[210] !m-0 overflow-clip select-none"
      style={{ background: `radial-gradient(ellipse 90% 70% at 50% 110%, #0d2818 0%, ${SCENE.night} 62%)`, color: SCENE.white }}
    >
      <style>{KEYFRAMES}</style>

      <div key={run} className="absolute inset-0">
        {/* --- The stadium (decoration only) --- */}
        <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
          {/* Floodlights flicker on, their beams sway over the pitch */}
          <div className="absolute inset-0" style={enter('cc-lights', 1, 0, 'linear')}>
            {([
              { side: 'left' as const, base: -34 },
              { side: 'right' as const, base: 34 },
            ]).map(({ side, base }) => (
              <div key={side} className="absolute top-[5%]" style={{ [side]: '5%' }}>
                <div className="relative w-10 h-5 rounded-sm grid grid-cols-4 gap-0.5 p-0.5" style={{ background: '#1b1f24' }}>
                  {Array.from({ length: 8 }).map((_, i) => (
                    <span key={i} className="rounded-full" style={{ background: '#fffbe6', boxShadow: '0 0 6px 2px rgba(255,250,220,.7)' }} />
                  ))}
                  <div className="absolute left-1/2 top-1/2 w-0 h-0">
                    <div
                      className="absolute top-0 -left-[28vw] w-[56vw] h-[115vh]"
                      style={
                        {
                          '--base': `${base}deg`,
                          transformOrigin: '50% 0',
                          transform: `rotate(${base}deg)`,
                          clipPath: 'polygon(47% 0, 53% 0, 100% 100%, 0 100%)',
                          background: 'linear-gradient(to bottom, rgba(255,250,225,.26), rgba(255,250,225,0) 78%)',
                          mixBlendMode: 'screen',
                          animation: reduced ? undefined : `cc-beam ${side === 'left' ? 5.5 : 6.3}s ease-in-out infinite alternate`,
                        } as React.CSSProperties
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Fireworks over the stands */}
          {!reduced &&
            FIREWORKS.map((f, b) => {
              const colour = palette[b % palette.length];
              return (
                <div key={b} className="absolute w-0 h-0" style={{ left: `${f.left}%`, top: `${f.top}%` }}>
                  <span
                    className="absolute left-0 top-0 w-2.5 h-2.5 rounded-full"
                    style={{ background: '#fff', boxShadow: `0 0 18px 8px ${colour}`, animation: `cc-core 3s ease-out ${f.delay}s infinite both` }}
                  />
                  {Array.from({ length: 16 }).map((_, i) => (
                    <span
                      key={i}
                      className="absolute left-0 top-0 h-[3px] w-3 rounded-full"
                      style={
                        {
                          '--a': `${(i * 360) / 16}deg`,
                          '--r': `${f.radius}px`,
                          background: i % 3 === 0 ? '#fff' : colour,
                          boxShadow: `0 0 6px ${colour}`,
                          transformOrigin: '0 50%',
                          animation: `cc-burst 3s cubic-bezier(.15,.7,.3,1) ${f.delay}s infinite both`,
                        } as React.CSSProperties
                      }
                    />
                  ))}
                </div>
              );
            })}

          {/* The crowd: two rows of heads jumping, camera flashes, flags in the champion's colours */}
          <div className="absolute inset-x-0 bottom-[60px] h-[30%]" style={{ background: SCENE.crowd }}>
            {[0, 1].map((row) => (
              <div
                key={row}
                className="absolute inset-0"
                style={{
                  backgroundImage: `radial-gradient(circle at 50% 40%, ${SCENE.crowdHead} 4.5px, transparent 5px)`,
                  backgroundSize: '13px 12px',
                  backgroundPosition: row ? '6px 6px' : '0 0',
                  animation: reduced ? undefined : `cc-jump .45s ease-in-out ${row * 0.22}s infinite alternate`,
                }}
              />
            ))}
            {!reduced &&
              pieces.flashes.map((f, i) => (
                <span
                  key={i}
                  className="absolute rounded-full"
                  style={{
                    left: `${f.left}%`,
                    top: `${f.top}%`,
                    width: f.size,
                    height: f.size,
                    background: '#fff',
                    boxShadow: '0 0 10px 4px rgba(255,255,255,.75)',
                    animation: `cc-flash ${f.dur}s linear ${f.delay}s infinite both`,
                  }}
                />
              ))}
            <div className="absolute inset-x-0 -top-7 flex justify-around">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="relative w-[2px] h-8" style={{ background: '#9aa0a6' }}>
                  <div
                    className="absolute left-[2px] top-0 w-6 h-4"
                    style={{
                      background: `linear-gradient(to bottom, ${kit.shirt} 0 34%, ${kit.number} 34% 66%, ${kit.shirt} 66%)`,
                      boxShadow: `0 0 0 1px ${kit.outline}66`,
                      transformOrigin: '0 50%',
                      animation: reduced ? undefined : `cc-wave 1.1s ease-in-out ${i * 0.13}s infinite`,
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Advertising board and the touchline */}
          <div
            className="absolute inset-x-0 bottom-6 h-9 overflow-hidden border-y"
            style={{ background: SCENE.board, borderColor: SCENE.faint }}
          >
            <div className="flex w-max" style={{ animation: reduced ? undefined : 'cc-marquee 24s linear infinite' }}>
              {[0, 1].map((copy) => (
                <div key={copy} className="flex shrink-0">
                  {marqueeItems.map((text, i) => (
                    <span
                      key={i}
                      className="font-display text-2xl leading-9 tracking-[0.2em] uppercase px-6 whitespace-nowrap"
                      style={{ color: i % 2 === 0 ? SCENE.gold : marqueeColour }}
                    >
                      {text} ★
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <div
              className="absolute inset-0"
              style={{ backgroundImage: 'radial-gradient(rgba(0,0,0,.55) 1px, transparent 1.3px)', backgroundSize: '3px 3px' }}
            />
          </div>
          <div
            className="absolute inset-x-0 bottom-0 h-6"
            style={{ background: SCENE.grass, backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,.05) 0 60px, transparent 60px 120px)' }}
          />

          {/* The ball flies in from the corner flag and bursts into confetti cannons */}
          {!reduced && (
            <>
              <div className="absolute left-[6vw] bottom-[12vh]" style={{ '--bx': '44vw', animation: 'cc-ball-x .95s linear .2s both' } as React.CSSProperties}>
                <div
                  className="w-9 h-9 rounded-full relative"
                  style={{ '--by': '-60vh', background: '#fff', animation: 'cc-ball-y .95s cubic-bezier(.2,.85,.45,1) .2s both' } as React.CSSProperties}
                >
                  <Ball className="absolute inset-0 w-full h-full text-[#141414]" />
                </div>
              </div>
              {([
                { side: 'left' as const, list: pieces.left },
                { side: 'right' as const, list: pieces.right },
              ]).map(({ side, list }) => (
                <div key={side} className="absolute bottom-[64px] w-0 h-0" style={{ [side]: '5%' }}>
                  <span
                    className="absolute w-24 h-24 rounded-full"
                    style={{ background: `radial-gradient(circle, #fff 0%, ${SCENE.gold} 35%, transparent 70%)`, animation: 'cc-impact .7s ease-out 1.1s both' }}
                  />
                  {list.map((p, i) => (
                    <span
                      key={i}
                      className="absolute"
                      style={
                        {
                          '--x': `${p.x}vw`,
                          '--y': `${p.y}vh`,
                          width: p.w,
                          height: p.h,
                          background: p.colour,
                          animation: `cc-cannon ${p.dur}s linear ${p.delay}s both`,
                        } as React.CSSProperties
                      }
                    />
                  ))}
                </div>
              ))}
              {/* Ticker tape keeps falling */}
              {pieces.confetti.map((p, i) => (
                <div
                  key={i}
                  className="absolute top-[-24px]"
                  style={{ left: `${p.left}%`, '--drift': `${p.drift}vw`, animation: `cc-fall ${p.fall}s linear ${p.delay}s infinite` } as React.CSSProperties}
                >
                  <div style={{ animation: `cc-sway ${p.sway}s ease-in-out ${p.delay}s infinite alternate` }}>
                    <div
                      className={p.round ? 'rounded-full' : ''}
                      style={
                        {
                          width: p.w,
                          height: p.round ? p.w : p.h,
                          background: p.colour,
                          '--sx': `${p.sx}deg`,
                          '--sz': `${p.sz}deg`,
                          animation: `cc-spin ${p.spin}s linear infinite`,
                        } as React.CSSProperties
                      }
                    />
                  </div>
                </div>
              ))}
            </>
          )}

          {/* Keeps the words readable over the busy stadium */}
          <div
            className="absolute inset-0"
            style={{ background: 'radial-gradient(ellipse 62% 58% at 50% 46%, rgba(8,9,11,.84) 0%, rgba(8,9,11,.4) 62%, rgba(8,9,11,0) 82%)' }}
          />
        </div>

        {/* --- The ceremony --- */}
        <div className="absolute inset-0 overflow-y-auto">
          {/* Sizes step up only on tall windows, so a laptop screen shows it all above the advertising board */}
          <div className="min-h-full flex flex-col items-center justify-center gap-3 sm:gap-4 [@media(min-height:860px)]:gap-5 px-4 pt-14 pb-20 text-center">
            {competition && (
              <span className="font-cond font-bold text-[11px] sm:text-xs uppercase tracking-[0.24em]" style={{ color: SCENE.muted, ...enter('cc-rise', 0.5, 1.2) }}>
                {competition} · Season complete
              </span>
            )}

            {/* The trophy is lifted where the ball burst */}
            <div
              className="relative w-24 h-[7.5rem] [@media(min-height:860px)]:sm:w-32 [@media(min-height:860px)]:sm:h-40"
              style={enter('cc-lift', 0.9, 1.3)}
            >
              <span
                className="absolute left-1/2 top-[42%] w-[230%] aspect-square rounded-full"
                style={{
                  background: `radial-gradient(circle, rgba(245,196,0,.45) 0%, rgba(245,196,0,.12) 40%, transparent 68%)`,
                  transform: 'translate(-50%, -50%)',
                  animation: reduced ? undefined : 'cc-glow 1.6s ease-in-out 2.2s infinite alternate',
                }}
                aria-hidden="true"
              />
              {!reduced && (
                <span
                  className="absolute left-1/2 top-[40%] w-[320%] aspect-square rounded-full"
                  style={{ background: 'radial-gradient(circle, #fff 0%, rgba(255,241,166,.6) 30%, transparent 65%)', animation: 'cc-impact .8s ease-out 1.1s both' }}
                  aria-hidden="true"
                />
              )}
              <div className="relative w-full h-full" style={reduced ? undefined : { animation: 'cc-hover 1.4s ease-in-out 2.2s infinite alternate' }}>
                <Trophy shine={!reduced} />
              </div>
              {!reduced &&
                SPARKLES.map((s, i) => (
                  <span
                    key={i}
                    className="absolute"
                    style={{
                      left: s.left,
                      top: s.top,
                      width: s.size,
                      height: s.size,
                      animation: `cc-twinkle 1.8s ease-in-out ${s.delay}s infinite both`,
                    }}
                    aria-hidden="true"
                  >
                    <Sparkle colour={i % 2 ? SCENE.white : SCENE.gold} />
                  </span>
                ))}
            </div>

            <h2
              id="champions-title"
              className="font-display leading-[0.9] text-[3.6rem] sm:text-7xl [@media(min-height:860px)]:sm:text-8xl [@media(min-height:860px)]:lg:text-9xl tracking-[0.05em]"
              style={{ color: SCENE.gold }}
            >
              <span className="sr-only">{championName} are the champions</span>
              <span aria-hidden="true" style={{ textShadow: '0 4px 0 #7a5600, 0 0 28px rgba(245,196,0,.45)' }}>
                {letters.map((l, i) => (
                  <span key={i} className="inline-block" style={enter('cc-drop', 0.55, 1.15 + i * 0.06, 'cubic-bezier(.2,.8,.3,1.25)')}>
                    {l}
                  </span>
                ))}
              </span>
            </h2>

            <div className="flex items-center justify-center gap-3 max-w-full" style={enter('cc-rise', 0.6, 1.9)}>
              <TeamCrest name={championName} size={44} />
              <span className="font-display text-4xl sm:text-5xl [@media(min-height:860px)]:sm:text-6xl leading-none break-words min-w-0">{championName}</span>
              <KitShirt kit={kit} size={40} title={`${championName} kit`} />
            </div>

            {/* The road to the title */}
            {shownRoad.length > 0 && (
              <div className="w-full max-w-3xl space-y-2" style={enter('cc-rise', 0.5, 2.2)}>
                <div className="flex items-center gap-3 font-cond font-bold text-[11px] uppercase tracking-[0.24em]" style={{ color: SCENE.muted }}>
                  <span className="flex-1 h-px" style={{ background: SCENE.faint }} />
                  Road to the title
                  <span className="flex-1 h-px" style={{ background: SCENE.faint }} />
                </div>
                <ol className="flex flex-wrap justify-center gap-2">
                  {shownRoad.map((m, i) => (
                    <li
                      key={m.id}
                      className="min-w-[7.5rem] max-w-[11rem] px-3 py-1.5 text-left border-l-4"
                      style={{ background: 'rgba(255,255,255,.06)', borderColor: RESULT_COLOUR[m.result], ...enter('cc-rise', 0.4, 2.35 + i * 0.1) }}
                    >
                      <span className="block font-cond font-bold text-[10px] uppercase tracking-[0.16em]" style={{ color: SCENE.muted }}>
                        {m.stage}
                      </span>
                      <span className="block font-display text-2xl leading-tight tabular-nums">
                        {m.scored}–{m.conceded}
                        {m.pens && (
                          <span className="font-cond font-bold text-xs align-middle ml-1" style={{ color: SCENE.muted }}>
                            ({m.pens[0]}–{m.pens[1]} pens)
                          </span>
                        )}
                      </span>
                      <span className="block text-xs truncate" style={{ color: SCENE.muted }}>
                        v {m.opponent}
                      </span>
                    </li>
                  ))}
                </ol>
                {road.length > shownRoad.length && (
                  <p className="text-[11px]" style={{ color: SCENE.muted }}>
                    and {road.length - shownRoad.length} earlier {road.length - shownRoad.length === 1 ? 'match' : 'matches'}
                  </p>
                )}
              </div>
            )}

            {/* The season in numbers */}
            {road.length > 0 && (
              <dl className="grid grid-cols-4 divide-x max-w-md w-full" style={{ borderColor: SCENE.faint, ...enter('cc-rise', 0.5, 2.8) }}>
                {[
                  ['Played', totals.played],
                  ['Won', totals.won],
                  ['Scored', totals.scored],
                  ['Conceded', totals.conceded],
                ].map(([label, value]) => (
                  <div key={label} className="px-2" style={{ borderColor: SCENE.faint }}>
                    <dt className="font-cond font-bold text-[10px] uppercase tracking-[0.16em]" style={{ color: SCENE.muted }}>
                      {label}
                    </dt>
                    <dd className="font-display text-3xl leading-none tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {ownScorer && (
              <p className="text-sm" style={{ color: SCENE.muted, ...enter('cc-rise', 0.5, 3) }}>
                <span className="font-cond font-bold uppercase tracking-[0.16em] text-xs" style={{ color: SCENE.gold }}>
                  {goldenBoot ? 'Golden Boot' : 'Top scorer'}
                </span>{' '}
                {ownScorer.playerName} · {ownScorer.count} {ownScorer.count === 1 ? 'goal' : 'goals'}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1" style={enter('cc-rise', 0.5, 3.1)}>
              <button
                type="button"
                onClick={() => setRun((r) => r + 1)}
                className="press px-5 py-2.5 rounded-full border font-cond font-bold text-xs uppercase tracking-[0.14em] flex items-center gap-1.5 hover:bg-[rgba(255,255,255,0.08)] transition-colors"
                style={{ borderColor: 'rgba(255,255,255,.35)', color: SCENE.white }}
              >
                <Retry className="w-4 h-4" />
                Celebrate again
              </button>
              <button
                ref={primary}
                type="button"
                onClick={onClose}
                className="press px-5 py-2.5 rounded-full font-cond font-bold text-xs uppercase tracking-[0.14em] hover:opacity-90 transition-opacity"
                style={{ background: SCENE.gold, color: '#141414' }}
              >
                Back to the tournament
              </button>
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onClose}
        aria-label="Close the celebration"
        className="absolute top-4 right-4 z-10 p-2 rounded-full hover:bg-[rgba(255,255,255,0.18)] transition-colors"
        style={{ background: SCENE.faint, color: SCENE.white }}
      >
        <Close className="w-5 h-5" />
      </button>
    </div>
  );
}
