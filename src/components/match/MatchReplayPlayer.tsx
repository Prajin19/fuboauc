'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ball, Card, Clock, Glove, Pause, Play, Skip, Star } from '@/components/icons';
import { TeamCrest } from '@/components/ui/TeamCrest';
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

export interface MatchReplayPlayerProps {
  replay: MatchReplay;
  stage: string;
  roundNumber: number;
  /** Watching the room's live match: starts where the match is now. */
  live?: { elapsedMs: number; receivedAt: number } | null;
  reportText?: string | null;
}

const SPEEDS = [1, 2, 4] as const;
const CELEBRATION_MS = 1800;
const PERIOD_KINDS: ReadonlySet<ReplayKind> = new Set<ReplayKind>([
  'KICK_OFF', 'HALF_TIME', 'SECOND_HALF', 'FULL_TIME', 'EXTRA_TIME', 'EXTRA_HALF_TIME', 'EXTRA_SECOND_HALF', 'END_EXTRA_TIME', 'SHOOTOUT_START', 'SHOOTOUT_END',
]);
/** Team keys on the page, told apart by shape so they differ in every theme: home solid, away hollow. */
const TEAM_KEY: Record<ReplaySide, string> = {
  home: 'rounded-full text-ink bg-current',
  away: 'rounded-full bg-canvas border-2 border-ink',
};
const KEY_KINDS: ReadonlySet<ReplayKind> = new Set<ReplayKind>(['GOAL', 'PENALTY_GOAL', 'RED', 'SHOOTOUT_END']);

function EntryIcon({ kind }: { kind: ReplayKind }) {
  if (kind === 'GOAL' || kind === 'PENALTY_GOAL' || kind === 'SHOOTOUT_GOAL') return <Ball className="w-4 h-4 text-arena-green" />;
  if (kind === 'SAVE' || kind === 'PENALTY_MISS' || kind === 'SHOOTOUT_MISS') return <Glove className="w-4 h-4 text-ink" />;
  if (kind === 'YELLOW') return <Card className="w-4 h-4 text-arena-gold" />;
  if (kind === 'RED') return <Card className="w-4 h-4 text-arena-rose" />;
  if (PERIOD_KINDS.has(kind)) return <Clock className="w-4 h-4 text-arena-muted" />;
  return <span className="block w-1.5 h-1.5 mx-[5px] rounded-full bg-hairline" aria-hidden="true" />;
}

function StatBar({ label, home, away, suffix = '' }: { label: string; home: number; away: number; suffix?: string }) {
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
      <div className="h-1.5 w-full flex bg-hairline-soft overflow-hidden">
        {total > 0 && (
          <>
            <div className="h-full text-ink bg-current transition-all duration-500" style={{ width: `${homePct}%` }} />
            <div className="h-full bg-hairline transition-all duration-500" style={{ width: `${100 - homePct}%` }} />
          </>
        )}
      </div>
    </div>
  );
}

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
 * this viewer's picture.
 */
export function MatchReplayPlayer({ replay, stage, roundNumber, live, reportText }: MatchReplayPlayerProps) {
  const duration = useMemo(() => replayDurationMs(replay), [replay]);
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
    reanchor();
    if (!playing && ms >= duration) anchor.current = { wall: performance.now(), ms: 0 };
    setPlaying(!playing);
  };
  const skipToEnd = () => {
    anchor.current = { wall: performance.now(), ms: duration };
    setNow(performance.now());
  };

  const t = timelineAt(replay, ms);
  const state = liveStateAt(replay, t);
  const entry: ReplayEntry | null = state.index >= 0 ? replay.entries[state.index] : null;
  const finished = ms >= duration - FINAL_HOLD_MS;
  const celebrating =
    !!entry && (entry.kind === 'GOAL' || entry.kind === 'PENALTY_GOAL') && ms - msAtTimeline(replay, entry.t) < CELEBRATION_MS;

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

  return (
    <section className="border border-hairline-soft bg-canvas" aria-label={`${replay.home.name} against ${replay.away.name}`}>
      {/* Scoreboard */}
      <div className="px-4 pt-4 pb-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="kicker">
            {stage.replace(/_/g, ' ')} · Round {roundNumber}
          </span>
          {live && !finished ? (
            <span className="px-2 py-0.5 rounded-full bg-arena-rose text-white font-cond font-bold text-[11px] tracking-[0.12em] animate-pulse">LIVE</span>
          ) : (
            <span className="px-2 py-0.5 rounded-full border border-hairline-soft text-arena-muted font-cond font-bold text-[11px] tracking-[0.12em]">REPLAY</span>
          )}
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="flex items-center justify-end gap-2 min-w-0">
            <span className="font-cond font-bold text-base sm:text-xl uppercase tracking-wide text-ink truncate">{replay.home.name}</span>
            <span className={`w-3 h-3 flex-shrink-0 ${TEAM_KEY.home}`} aria-hidden="true" />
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
            <span className={`w-3 h-3 flex-shrink-0 ${TEAM_KEY.away}`} aria-hidden="true" />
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
        {/* Progress, with the goals scored so far */}
        <div className="relative h-1.5 bg-hairline-soft" aria-hidden="true">
          <div className="absolute inset-y-0 left-0 bg-arena-green" style={{ width: `${(ms / duration) * 100}%` }} />
          {goalsSoFar.map((g, i) => (
            <span
              key={i}
              className={`absolute top-1/2 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 ${TEAM_KEY[g.side as ReplaySide]}`}
              style={{ left: `${(msAtTimeline(replay, g.t) / duration) * 100}%` }}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] border-t border-hairline-soft">
        {/* Pitch and controls */}
        <div className="p-3 sm:p-4 space-y-3 min-w-0">
          <ReplayPitch replay={replay} entry={entry} celebrating={celebrating} sentOff={sentOff} speed={speed} />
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
          <div className="min-h-[2.75rem] border-t border-hairline-soft pt-2 text-sm text-ink flex items-start gap-2" aria-live="polite">
            {latest ? (
              <>
                <span className="font-cond font-bold text-arena-green w-10 flex-shrink-0">{minuteLabel(latest)}</span>
                <span className={KEY_KINDS.has(latest.kind) ? 'font-semibold' : ''}>{latest.text}</span>
              </>
            ) : (
              <span className="text-arena-muted">The players are coming out…</span>
            )}
          </div>
        </div>

        {/* Commentary, stats and lineups */}
        <div className="border-t lg:border-t-0 lg:border-l border-hairline-soft flex flex-col min-w-0">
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
            <ol className="flex-1 max-h-[420px] overflow-y-auto divide-y divide-hairline-soft">
              {feed.length === 0 && <li className="p-4 text-xs text-arena-muted">Kick-off is moments away.</li>}
              {feed.map((e, i) => (
                <li
                  key={`${e.t}-${i}`}
                  className={`flex items-start gap-2 px-3 py-2 text-xs ${KEY_KINDS.has(e.kind) ? 'bg-arena-surface font-semibold text-ink' : 'text-ink'} ${
                    i === 0 ? 'animate-rise' : ''
                  }`}
                >
                  <span className="font-cond font-bold text-arena-muted w-10 flex-shrink-0 tabular-nums">{minuteLabel(e)}</span>
                  <span className="flex-shrink-0 mt-px">
                    <EntryIcon kind={e.kind} />
                  </span>
                  <span>{e.text}</span>
                </li>
              ))}
            </ol>
          )}

          {tab === 'stats' && (
            <div className="p-4 space-y-3">
              <StatBar label="Possession" home={home.possession} away={away.possession} suffix="%" />
              <StatBar label="Shots" home={home.shots} away={away.shots} />
              <StatBar label="On target" home={home.onTarget} away={away.onTarget} />
              <StatBar label="Saves" home={home.saves} away={away.saves} />
              <StatBar label="Corners" home={home.corners} away={away.corners} />
              <StatBar label="Fouls" home={home.fouls} away={away.fouls} />
              <StatBar label="Offsides" home={home.offsides} away={away.offsides} />
              <StatBar label="Yellow cards" home={home.yellow} away={away.yellow} />
              <StatBar label="Red cards" home={home.red} away={away.red} />
              {finished && (
                <>
                  <StatBar label="Expected goals (xG)" home={final.home.xg} away={final.away.xg} />
                  <StatBar label="Big chances" home={final.home.bigChances} away={final.away.bigChances} />
                  <StatBar label="Passes" home={final.home.passes} away={final.away.passes} />
                  <StatBar label="Pass accuracy" home={final.home.passAccuracy} away={final.away.passAccuracy} suffix="%" />
                  <StatBar label="Tackles & interceptions" home={final.home.tackles} away={final.away.tackles} />
                </>
              )}
            </div>
          )}

          {tab === 'lineups' && (
            <div className="grid grid-cols-2 divide-x divide-hairline-soft max-h-[420px] overflow-y-auto">
              {(['home', 'away'] as const).map((side) => (
                <ul key={side} className="p-2 space-y-1">
                  <li className="kicker px-1 pb-1">
                    {replay[side].name} · {replay[side].formation.replace(/^F_/, '').split('').join('-').replace(/-+/g, '-')}
                  </li>
                  {replay[side].players.map((p) => {
                    const st = replay.players.find((x) => x.id === p.id);
                    const goals = goalsSoFar.filter((g) => g.player === p.id).length;
                    const cards = seen.filter((e) => (e.kind === 'YELLOW' || e.kind === 'RED') && e.player === p.id);
                    return (
                      <li key={p.id} className="flex items-center gap-1.5 text-[11px] px-1">
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center font-cond font-bold text-[10px] flex-shrink-0 ${
                            side === 'home' ? 'bg-ink text-white' : 'border-2 border-ink text-ink'
                          }`}
                        >
                          {p.number}
                        </span>
                        <span className={`truncate flex-1 ${sentOff.has(p.id) ? 'line-through text-arena-muted' : 'text-ink'}`}>{p.name}</span>
                        {Array.from({ length: goals }).map((_, i) => (
                          <Ball key={i} className="w-3 h-3 text-arena-green flex-shrink-0" />
                        ))}
                        {cards.map((c, i) => (
                          <Card key={i} className={`w-3 h-3 flex-shrink-0 ${c.kind === 'RED' ? 'text-arena-rose' : 'text-arena-gold'}`} />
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
      {finished && (
        <div className="border-t border-hairline-soft p-4 grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-4 animate-fade-in">
          {mvp && (
            <div className="bg-ink text-white p-4 space-y-2">
              <div className="flex items-center gap-1.5 font-cond font-bold text-[11px] uppercase tracking-[0.12em]">
                <Star className="w-4 h-4 text-arena-gold" />
                Player of the Match
              </div>
              <div className="font-display text-3xl leading-none">{mvp.name}</div>
              <div className="text-xs text-white/70">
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
                  <div key={side} className="space-y-1">
                    <div className="kicker">{replay[side].name}</div>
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
      )}
    </section>
  );
}
