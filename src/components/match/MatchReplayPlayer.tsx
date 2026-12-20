'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ball, Card, Clock, Collapse, Expand, Glove, Pause, Play, Skip, Star } from '@/components/icons';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { FULLSCREEN_FRAME, useFullscreen, type FullscreenControl } from '@/components/common/useFullscreen';
import type { MatchReplay, ReplayEntry, ReplayKind, ReplaySide } from '@/modules/simulation/replay-types';
import {
  FINAL_HOLD_MS,
  clockLabel,
  liveStateAt,
  minuteLabel,
  msAtTimeline,
  phaseLabel,
  replayDurationMs,
  timelineAt,
  type LiveTeamStats,
} from '@/modules/simulation/replay-playback';
import { ReplayPitch } from './ReplayPitch';
import { KitShirt } from './KitShirt';
import { matchKits, type Kit } from './team-kits';

export interface MatchReplayPlayerProps {
  replay: MatchReplay;
  stage: string;
  roundNumber: number;
  /** Watching the room's live match: starts where the match is now. */
  live?: { elapsedMs: number; receivedAt: number } | null;
  reportText?: string | null;
  /**
   * Full screen kept by the parent, on an element around the player (FULLSCREEN_FRAME while
   * active), so it stays on when the player is swapped for the next match. Without it the player
   * takes itself full screen.
   */
  fullscreen?: FullscreenControl;
}

const SPEEDS = [1, 2, 4] as const;
const CELEBRATION_MS = 1800;
const PERIOD_KINDS: ReadonlySet<ReplayKind> = new Set<ReplayKind>([
  'KICK_OFF', 'HALF_TIME', 'SECOND_HALF', 'FULL_TIME', 'EXTRA_TIME', 'EXTRA_HALF_TIME', 'EXTRA_SECOND_HALF', 'END_EXTRA_TIME', 'SHOOTOUT_START', 'SHOOTOUT_END',
]);
/** Kinds whose own icon is shown next to the team's shirt in the commentary. */
const ICON_KINDS: ReadonlySet<ReplayKind> = new Set<ReplayKind>([
  'GOAL', 'PENALTY_GOAL', 'SHOOTOUT_GOAL', 'SAVE', 'PENALTY_MISS', 'SHOOTOUT_MISS', 'YELLOW', 'RED',
]);
const KEY_KINDS: ReadonlySet<ReplayKind> = new Set<ReplayKind>(['GOAL', 'PENALTY_GOAL', 'RED', 'SHOOTOUT_END']);

function EntryIcon({ kind }: { kind: ReplayKind }) {
  if (kind === 'GOAL' || kind === 'PENALTY_GOAL' || kind === 'SHOOTOUT_GOAL') return <Ball className="w-4 h-4 text-arena-green" />;
  if (kind === 'SAVE' || kind === 'PENALTY_MISS' || kind === 'SHOOTOUT_MISS') return <Glove className="w-4 h-4 text-ink" />;
  // A referee's card keeps its real colour in every theme, as on the tournament page.
  if (kind === 'YELLOW') return <Card className="w-4 h-4 text-[#f5c400]" />;
  if (kind === 'RED') return <Card className="w-4 h-4 text-arena-rose" />;
  if (PERIOD_KINDS.has(kind)) return <Clock className="w-4 h-4 text-arena-muted" />;
  return <span className="block w-1.5 h-1.5 mx-[5px] rounded-full bg-hairline" aria-hidden="true" />;
}

function StatBar({
  label,
  home,
  away,
  suffix = '',
  kits,
}: {
  label: string;
  home: number;
  away: number;
  suffix?: string;
  kits: Record<ReplaySide, Kit>;
}) {
  const total = home + away;
  const homePct = total > 0 ? (home / total) * 100 : 50;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between font-cond font-bold text-sm">
        <span className="text-ink tabular-nums">
          {home}
          {suffix}
        </span>
        <span className="text-[11px] uppercase tracking-[0.12em] text-arena-muted font-sans font-semibold">{label}</span>
        <span className="text-ink tabular-nums">
          {away}
          {suffix}
        </span>
      </div>
      <div className="h-2 w-full flex gap-px bg-hairline-soft overflow-hidden">
        {total > 0 && (
          <>
            <div className="h-full transition-all duration-500" style={barStyle(kits.home, homePct)} />
            <div className="h-full transition-all duration-500" style={barStyle(kits.away, 100 - homePct)} />
          </>
        )}
      </div>
    </div>
  );
}

/** A stat bar segment in a team's kit, outlined faintly so white or black kits show on any page. */
const barStyle = (kit: Kit, pct: number): React.CSSProperties => ({
  width: `${pct}%`,
  background: kit.shirt,
  boxShadow: 'inset 0 0 0 1px rgb(var(--c-ink) / 0.25)',
});

function ratingClass(r: number) {
  if (r >= 8) return 'bg-arena-green text-white';
  if (r >= 7) return 'bg-ink text-white';
  if (r < 6) return 'bg-arena-rose text-white';
  return 'bg-hairline text-ink';
}

/**
 * A match replay: scoreboard with a running clock, the animated pitch, speed controls, the
 * commentary, live stats and lineups, then the full-time panel (stats, scorers, player match
 * ratings, Player of the Match). Live: starts at the live minute; speed and pause only change
 * this viewer's picture. Full screen: a slim scoreboard on top, the pitch as large as it fits and
 * the commentary down the side (below the pitch on an upright phone).
 */
export function MatchReplayPlayer({ replay, stage, roundNumber, live, reportText, fullscreen }: MatchReplayPlayerProps) {
  const ownFullscreen = useFullscreen<HTMLElement>();
  const ownsFrame = !fullscreen;
  const fs = (fullscreen ?? ownFullscreen).active;
  const toggleFullscreen = (fullscreen ?? ownFullscreen).toggle;
  const duration = useMemo(() => replayDurationMs(replay), [replay]);
  const kits = useMemo(() => matchKits(replay.home.name, replay.away.name), [replay]);
  const startMs = live ? Math.min(duration, live.elapsedMs + Math.max(0, Date.now() - live.receivedAt)) : 0;
  const [speed, setSpeed] = useState<number>(1);
  const [playing, setPlaying] = useState(true);
  const anchor = useRef({ wall: 0, ms: startMs });
  const [now, setNow] = useState(0);
  const [tab, setTab] = useState<'commentary' | 'stats' | 'lineups'>('commentary');

  useEffect(() => {
    anchor.current = { wall: performance.now(), ms: startMs };
    setNow(performance.now());
    const timer = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(timer);
    // The replay starts once, where it is when the player opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const msNow = (at = now) => Math.min(duration, Math.max(0, anchor.current.ms + (playing ? (at - anchor.current.wall) * speed : 0)));
  const ms = msNow();
  const reanchor = () => {
    const at = performance.now();
    anchor.current = { wall: at, ms: msNow(at) };
  };
  const changeSpeed = (s: number) => {
    reanchor();
    setSpeed(s);
    if (!playing) setPlaying(true);
  };
  const togglePlay = () => {
    // At the end (paused or not) the button reads Replay: start again from kick-off.
    if (ms >= duration) {
      anchor.current = { wall: performance.now(), ms: 0 };
      setNow(performance.now());
      setPlaying(true);
      return;
    }
    reanchor();
    setPlaying(!playing);
  };
  const skipToEnd = () => {
    anchor.current = { wall: performance.now(), ms: duration };
    setNow(performance.now());
  };

  const t = timelineAt(replay, ms);
  const state = liveStateAt(replay, t);
  // The pitch holds a goal for its celebration even when the next moment comes sooner (play runs
  // at about 2.5 minutes a second); the commentary carries on meanwhile.
  let pitchIndex = state.index;
  for (let i = state.index; i >= 0; i--) {
    const e = replay.entries[i];
    if (ms - msAtTimeline(replay, e.t) >= CELEBRATION_MS) break;
    if (e.kind === 'GOAL' || e.kind === 'PENALTY_GOAL') {
      pitchIndex = i;
      break;
    }
  }
  const pitchEntry: ReplayEntry | null = pitchIndex >= 0 ? replay.entries[pitchIndex] : null;
  const prevBall = pitchIndex > 0 ? replay.entries[pitchIndex - 1].ball : null;
  const finished = ms >= duration - FINAL_HOLD_MS;
  const celebrating =
    !!pitchEntry && (pitchEntry.kind === 'GOAL' || pitchEntry.kind === 'PENALTY_GOAL') && ms - msAtTimeline(replay, pitchEntry.t) < CELEBRATION_MS;

  const names = useMemo(() => {
    const map = new Map<string, { name: string; side: ReplaySide; number: number; position: string }>();
    for (const side of ['home', 'away'] as const) for (const p of replay[side].players) map.set(p.id, { name: p.name, side, number: p.number, position: p.position });
    return map;
  }, [replay]);

  const seen = replay.entries.slice(0, state.index + 1);
  const sentOff = useMemo(
    () => new Set(replay.entries.slice(0, state.index + 1).filter((e) => e.kind === 'RED' && e.player).map((e) => e.player!)),
    [replay, state.index]
  );
  const feed = seen.filter((e) => e.text).reverse();
  const goalsSoFar = seen.filter((e) => e.kind === 'GOAL' || e.kind === 'PENALTY_GOAL');
  const latest = feed[0];

  const scoreLine = `${state.score[0]} – ${state.score[1]}`;
  const clock = clockLabel(replay, t);
  const phase = phaseLabel(replay, ms);
  const stats = (side: ReplaySide): LiveTeamStats & { possession: number } => ({
    ...state[side],
    possession: side === 'home' ? state.possession : 100 - state.possession,
  });
  const home = stats('home');
  const away = stats('away');
  const final = replay.stats;

  const playerLine = (side: ReplaySide) => {
    const goals = goalsSoFar.filter((g) => g.side === side);
    if (goals.length === 0) return null;
    const byName = new Map<string, string[]>();
    for (const g of goals) {
      const n = names.get(g.player!)?.name ?? '';
      byName.set(n, [...(byName.get(n) ?? []), minuteLabel(g) + (g.kind === 'PENALTY_GOAL' ? ' (pen)' : '')]);
    }
    return Array.from(byName, ([n, mins]) => `${n} ${mins.join(', ')}`).join(' · ');
  };

  const mvp = names.get(replay.mvp.playerId);
  const stageLabel = `${stage.replace(/_/g, ' ')} · Round ${roundNumber}`;

  const badge =
    live && !finished ? (
      <span className="px-2 py-0.5 rounded-full bg-arena-rose text-white font-cond font-bold text-[11px] tracking-[0.12em] animate-pulse">LIVE</span>
    ) : (
      <span className="px-2 py-0.5 rounded-full border border-hairline-soft text-arena-muted font-cond font-bold text-[11px] tracking-[0.12em]">REPLAY</span>
    );

  /* Progress, with the goals scored so far */
  const progress = (
    <div className="relative h-1.5 bg-hairline-soft" aria-hidden="true">
      <div className="absolute inset-y-0 left-0 bg-arena-green" style={{ width: `${(ms / duration) * 100}%` }} />
      {goalsSoFar.map((g, i) => (
        <span
          key={i}
          className="absolute top-1/2 w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            left: `${(msAtTimeline(replay, g.t) / duration) * 100}%`,
            background: kits[g.side as ReplaySide].shirt,
            boxShadow: `0 0 0 1.5px ${kits[g.side as ReplaySide].outline}`,
          }}
        />
      ))}
    </div>
  );

  /* Full time: Player of the Match, the scorers and the report. Compact in the full-screen side panel. */
  const fullTime = (compact: boolean) => (
    <div
      className={
        compact
          ? 'p-3 space-y-3 animate-fade-in'
          : 'border-t border-hairline-soft p-4 grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-4 animate-fade-in'
      }
    >
      {mvp && (
        <div className={`bg-ink text-white space-y-2 ${compact ? 'p-3' : 'p-4'}`}>
          <div className="flex items-center gap-1.5 font-cond font-bold text-[11px] uppercase tracking-[0.12em]">
            <Star className="w-4 h-4 text-arena-gold" />
            Player of the Match
          </div>
          <div className={`font-display leading-none ${compact ? 'text-2xl' : 'text-3xl'}`}>{mvp.name}</div>
          <div className="text-xs text-white/70 flex items-center gap-1.5">
            <KitShirt kit={kits[replay.mvp.side]} size={16} />
            {replay[replay.mvp.side].name} · {mvp.position}
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 bg-arena-green text-white font-cond font-bold text-sm tabular-nums">{replay.mvp.matchRating.toFixed(1)}</span>
            <span className="text-xs text-white/80">{replay.mvp.reason}</span>
          </div>
        </div>
      )}
      <div className="space-y-3 min-w-0">
        <div className="grid grid-cols-2 gap-4 text-xs">
          {(['home', 'away'] as const).map((side) => {
            const goals = replay.entries.filter((e) => (e.kind === 'GOAL' || e.kind === 'PENALTY_GOAL') && e.side === side);
            return (
              <div key={side} className="space-y-1 min-w-0">
                <div className="kicker flex items-center gap-1.5">
                  <KitShirt kit={kits[side]} size={16} />
                  <span className="truncate">{replay[side].name}</span>
                </div>
                {goals.length === 0 && <div className="text-arena-muted">No goals</div>}
                {goals.map((g, i) => (
                  <div key={i}>
                    <span className="font-cond font-bold text-ink mr-1">{minuteLabel(g)}</span>
                    <span className="font-semibold text-ink">{names.get(g.player!)?.name}</span>
                    {g.kind === 'PENALTY_GOAL' && <span className="text-arena-muted"> (pen)</span>}
                    {g.other && g.kind === 'GOAL' && <span className="block text-arena-muted">Assist: {names.get(g.other)?.name}</span>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        {reportText && <p className="text-xs text-arena-muted leading-relaxed whitespace-pre-line border-t border-hairline-soft pt-3">{reportText}</p>}
      </div>
    </div>
  );

  return (
    <section
      ref={ownsFrame ? ownFullscreen.ref : undefined}
      className={fs ? `flex flex-col h-full overflow-hidden bg-canvas ${ownsFrame ? FULLSCREEN_FRAME : ''}` : 'border border-hairline-soft bg-canvas'}
      aria-label={`${replay.home.name} against ${replay.away.name}`}
    >
      {fs ? (
        /* Full screen: the scoreboard in one slim row, to leave the height to the pitch */
        <div className="border-b border-hairline-soft">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4 px-3 sm:px-4 py-2">
            {/* Phones: no room for the badge beside the names; a live dot sits by the clock instead */}
            <div className="hidden sm:flex items-center gap-2 min-w-0">
              {badge}
              <span className="kicker truncate hidden md:block">{stageLabel}</span>
            </div>
            <div className="sm:hidden" />
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <span className="font-cond font-bold text-sm sm:text-lg uppercase tracking-wide text-ink truncate max-w-[8rem] sm:max-w-[14rem]">
                {replay.home.name}
              </span>
              <KitShirt kit={kits.home} size={22} title={`${replay.home.name} kit`} />
              <div className="text-center">
                <div className="font-display text-3xl sm:text-4xl leading-none text-ink tabular-nums" aria-live="polite">
                  {scoreLine}
                </div>
                <div className="flex items-center justify-center gap-1.5 font-cond font-bold text-[11px] uppercase tracking-[0.12em] text-arena-muted tabular-nums whitespace-nowrap">
                  {live && !finished && (
                    <span className="sm:hidden w-1.5 h-1.5 rounded-full bg-arena-rose animate-pulse">
                      <span className="sr-only">Live</span>
                    </span>
                  )}
                  <span>
                    {clock} · {phase}
                    {state.pens && ` · ${state.pens[0]}–${state.pens[1]} pens`}
                  </span>
                </div>
              </div>
              <KitShirt kit={kits.away} size={22} title={`${replay.away.name} kit`} />
              <span className="font-cond font-bold text-sm sm:text-lg uppercase tracking-wide text-ink truncate max-w-[8rem] sm:max-w-[14rem]">
                {replay.away.name}
              </span>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label="Exit full screen"
                className="px-3 py-1 rounded-full border border-hairline-soft text-ink hover:border-ink font-cond font-bold text-xs tracking-[0.12em] flex items-center gap-1.5"
              >
                <Collapse className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Exit full screen</span>
              </button>
            </div>
          </div>
          {progress}
        </div>
      ) : (
      /* Scoreboard */
      <div className="px-4 pt-4 pb-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="kicker">{stageLabel}</span>
          {badge}
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="flex items-center justify-end gap-2 min-w-0">
            <span className="font-cond font-bold text-base sm:text-xl uppercase tracking-wide text-ink truncate">{replay.home.name}</span>
            <KitShirt kit={kits.home} size={26} title={`${replay.home.name} kit`} />
            <TeamCrest name={replay.home.name} size={28} />
          </div>
          <div className="text-center">
            <div className="font-display text-5xl sm:text-6xl leading-none text-ink tabular-nums" aria-live="polite">
              {scoreLine}
            </div>
            {state.pens && (
              <div className="font-cond font-bold text-xs text-arena-muted">
                ({state.pens[0]} – {state.pens[1]} pens)
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <TeamCrest name={replay.away.name} size={28} />
            <KitShirt kit={kits.away} size={26} title={`${replay.away.name} kit`} />
            <span className="font-cond font-bold text-base sm:text-xl uppercase tracking-wide text-ink truncate">{replay.away.name}</span>
          </div>
        </div>
        <div className="flex items-center justify-center gap-2">
          <span className="font-cond font-bold text-xl tabular-nums text-ink">{clock}</span>
          <span className="px-2 py-0.5 rounded-full bg-arena-gold text-white font-cond font-bold text-[10px] uppercase tracking-[0.12em]">{phase}</span>
        </div>
        {(playerLine('home') || playerLine('away')) && (
          <div className="grid grid-cols-2 gap-3 text-[11px] text-arena-muted">
            <span className="text-right">{playerLine('home')}</span>
            <span>{playerLine('away')}</span>
          </div>
        )}
        {progress}
      </div>
      )}

      <div
        className={
          fs
            ? // Side by side whenever the screen lies wide; an upright phone puts the commentary under the pitch.
              'flex-1 min-h-0 grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)] landscape:grid-rows-1 landscape:grid-cols-[minmax(0,1fr)_clamp(260px,28vw,400px)]'
            : 'grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] border-t border-hairline-soft'
        }
      >
        {/* Pitch and controls */}
        <div className={fs ? 'p-2 sm:p-3 flex flex-col gap-2 min-w-0 min-h-0' : 'p-3 sm:p-4 space-y-3 min-w-0'}>
          {/* Full screen: the pitch keeps 16:9 and grows until the height or the width runs out; the
              space left over is letterboxed in the stands' colour, like a broadcast */}
          <div
            className={fs ? 'landscape:flex-1 landscape:min-h-0 landscape:[container-type:size] flex items-center justify-center' : undefined}
            style={fs ? { background: '#08090b' } : undefined}
          >
            <div className={fs ? 'relative w-full landscape:w-[min(100%,calc(100cqh*16/9))]' : 'relative'}>
              <ReplayPitch replay={replay} entry={pitchEntry} prevBall={prevBall} celebrating={celebrating} sentOff={sentOff} speed={speed} kits={kits} />
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={fs ? 'Exit full screen' : 'Full screen'}
                title={fs ? 'Exit full screen (Esc)' : 'Full screen'}
                className="absolute top-2 right-2 z-40 p-2 rounded-full opacity-80 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                // Over the stadium, which keeps its own colours in every theme.
                style={{ background: 'rgba(8,9,11,0.6)', color: '#ffffff' }}
              >
                {fs ? <Collapse className="w-5 h-5" /> : <Expand className="w-5 h-5" />}
              </button>
            </div>
          </div>
          {!fs && (
          <div className="flex items-center justify-between gap-3 font-cond font-bold text-[11px] uppercase tracking-[0.12em] text-ink">
            <span className="flex items-center gap-1.5 min-w-0">
              <KitShirt kit={kits.home} size={18} />
              <span className="truncate">{replay.home.name}</span>
              <span className="text-arena-muted whitespace-nowrap">attack →</span>
            </span>
            <span className="flex items-center gap-1.5 min-w-0">
              <span className="text-arena-muted whitespace-nowrap">← attack</span>
              <span className="truncate">{replay.away.name}</span>
              <KitShirt kit={kits.away} size={18} />
            </span>
          </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => changeSpeed(s)}
                aria-pressed={speed === s && playing}
                className={`px-3 py-1 rounded-full font-cond font-bold text-xs tracking-[0.12em] transition-colors ${
                  speed === s && playing ? 'bg-ink text-white' : 'border border-hairline-soft text-ink hover:border-ink'
                }`}
              >
                {s}×
              </button>
            ))}
            <button
              type="button"
              onClick={togglePlay}
              className="px-3 py-1 rounded-full border border-hairline-soft text-ink hover:border-ink font-cond font-bold text-xs tracking-[0.12em] flex items-center gap-1"
            >
              {playing && ms < duration ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {playing && ms < duration ? 'Pause' : ms >= duration ? 'Replay' : 'Play'}
            </button>
            {!finished && (
              <button
                type="button"
                onClick={skipToEnd}
                className="ml-auto px-3 py-1 rounded-full border border-hairline-soft text-ink hover:border-ink font-cond font-bold text-xs tracking-[0.12em] flex items-center gap-1"
              >
                <Skip className="w-3.5 h-3.5" />
                Skip to result
              </button>
            )}
          </div>
          {/* The latest line; full screen has the whole commentary beside the pitch instead */}
          {!fs && (
          <div className="min-h-[2.75rem] border-t border-hairline-soft pt-2 text-sm text-ink flex items-start gap-2" aria-live="polite">
            {latest ? (
              <>
                <span className="font-cond font-bold text-arena-green w-10 flex-shrink-0">{minuteLabel(latest)}</span>
                {latest.side && <KitShirt kit={kits[latest.side]} size={18} className="mt-px" title={replay[latest.side].name} />}
                <span className={KEY_KINDS.has(latest.kind) ? 'font-semibold' : ''}>{latest.text}</span>
              </>
            ) : (
              <span className="text-arena-muted">The players are coming out…</span>
            )}
          </div>
          )}
        </div>

        {/* Commentary, stats and lineups */}
        <div
          className={
            fs
              ? 'border-t landscape:border-t-0 landscape:border-l border-hairline-soft flex flex-col min-w-0 min-h-0'
              : 'border-t lg:border-t-0 lg:border-l border-hairline-soft flex flex-col min-w-0'
          }
        >
          <div className="flex border-b border-hairline-soft" role="tablist" aria-label="Match centre">
            {(['commentary', 'stats', 'lineups'] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`flex-1 py-2.5 font-cond font-bold text-xs uppercase tracking-[0.12em] border-b-2 -mb-px transition-colors ${
                  tab === id ? 'border-ink text-ink' : 'border-transparent text-arena-muted hover:text-ink'
                }`}
              >
                {id === 'commentary' ? 'Commentary' : id === 'stats' ? 'Stats' : 'Lineups'}
              </button>
            ))}
          </div>

          {tab === 'commentary' && (
            <ol className={`flex-1 overflow-y-auto divide-y divide-hairline-soft ${fs ? 'min-h-0' : 'max-h-[420px]'}`}>
              {/* Full screen: the full-time panel opens the commentary, newest first like the rest */}
              {fs && finished && <li>{fullTime(true)}</li>}
              {feed.length === 0 && <li className="p-4 text-xs text-arena-muted">Kick-off is moments away.</li>}
              {feed.map((e, i) => (
                <li
                  key={`${e.t}-${i}`}
                  className={`flex items-start gap-2 px-3 py-2 ${fs ? 'text-xs xl:text-sm' : 'text-xs'} ${
                    KEY_KINDS.has(e.kind) ? 'bg-arena-surface font-semibold text-ink' : 'text-ink'
                  } ${i === 0 ? 'animate-rise' : ''}`}
                >
                  <span className="font-cond font-bold text-arena-muted w-10 flex-shrink-0 tabular-nums">{minuteLabel(e)}</span>
                  <span className="flex-shrink-0 mt-px flex items-center gap-1">
                    {e.side ? <KitShirt kit={kits[e.side]} size={15} title={replay[e.side].name} /> : <EntryIcon kind={e.kind} />}
                    {e.side && ICON_KINDS.has(e.kind) && <EntryIcon kind={e.kind} />}
                  </span>
                  <span>{e.text}</span>
                </li>
              ))}
            </ol>
          )}

          {tab === 'stats' && (
            <div className={`p-4 space-y-3 ${fs ? 'flex-1 min-h-0 overflow-y-auto' : ''}`}>
              <StatBar kits={kits} label="Possession" home={home.possession} away={away.possession} suffix="%" />
              <StatBar kits={kits} label="Shots" home={home.shots} away={away.shots} />
              <StatBar kits={kits} label="On target" home={home.onTarget} away={away.onTarget} />
              <StatBar kits={kits} label="Saves" home={home.saves} away={away.saves} />
              <StatBar kits={kits} label="Corners" home={home.corners} away={away.corners} />
              <StatBar kits={kits} label="Fouls" home={home.fouls} away={away.fouls} />
              <StatBar kits={kits} label="Offsides" home={home.offsides} away={away.offsides} />
              <StatBar kits={kits} label="Yellow cards" home={home.yellow} away={away.yellow} />
              <StatBar kits={kits} label="Red cards" home={home.red} away={away.red} />
              {finished && (
                <>
                  <StatBar kits={kits} label="Expected goals (xG)" home={final.home.xg} away={final.away.xg} />
                  <StatBar kits={kits} label="Big chances" home={final.home.bigChances} away={final.away.bigChances} />
                  <StatBar kits={kits} label="Passes" home={final.home.passes} away={final.away.passes} />
                  <StatBar kits={kits} label="Pass accuracy" home={final.home.passAccuracy} away={final.away.passAccuracy} suffix="%" />
                  <StatBar kits={kits} label="Tackles & interceptions" home={final.home.tackles} away={final.away.tackles} />
                </>
              )}
            </div>
          )}

          {tab === 'lineups' && (
            <div className={`grid grid-cols-2 divide-x divide-hairline-soft overflow-y-auto ${fs ? 'flex-1 min-h-0' : 'max-h-[420px]'}`}>
              {(['home', 'away'] as const).map((side) => (
                <ul key={side} className="p-2 space-y-1">
                  <li className="kicker px-1 pb-1 flex items-center gap-1.5">
                    <KitShirt kit={kits[side]} size={16} />
                    {replay[side].name} · {replay[side].formation.replace(/^F_/, '').split('').join('-').replace(/-+/g, '-')}
                  </li>
                  {replay[side].players.map((p) => {
                    const st = replay.players.find((x) => x.id === p.id);
                    const goals = goalsSoFar.filter((g) => g.player === p.id).length;
                    const cards = seen.filter((e) => (e.kind === 'YELLOW' || e.kind === 'RED') && e.player === p.id);
                    return (
                      <li key={p.id} className="flex items-center gap-1.5 text-[11px] px-1">
                        <KitShirt kit={kits[side]} number={p.number} size={22} />
                        <span className={`truncate flex-1 ${sentOff.has(p.id) ? 'line-through text-arena-muted' : 'text-ink'}`}>{p.name}</span>
                        {Array.from({ length: goals }).map((_, i) => (
                          <Ball key={i} className="w-3 h-3 text-arena-green flex-shrink-0" />
                        ))}
                        {cards.map((c, i) => (
                          <Card key={i} className={`w-3 h-3 flex-shrink-0 ${c.kind === 'RED' ? 'text-arena-rose' : 'text-[#f5c400]'}`} />
                        ))}
                        {finished && st && (
                          <span className={`px-1 font-cond font-bold text-[10px] tabular-nums ${ratingClass(st.matchRating)}`}>{st.matchRating.toFixed(1)}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Full time */}
      {finished && !fs && fullTime(false)}
    </section>
  );
}
