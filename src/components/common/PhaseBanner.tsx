'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Clock } from '@/components/icons';
import { getClientSocket } from '@/lib/socket-client';
import { useNotification } from '@/components/common/NotificationContext';
import type { RoomPhase, RoomPhaseState } from '@/modules/rooms/room-phase.service';
import type { ArrivalStatus } from '@/server/socket/arrival-barrier';

const PHASES: Record<RoomPhase, { label: string; hint: string; page: string }> = {
  LOBBY: { label: 'Lobby', hint: 'Waiting for the auction to start', page: '' },
  AUCTION: { label: 'Auction', hint: 'Bidding is live', page: '/auction' },
  TRADING: { label: 'Trading', hint: 'Trade players with the other teams', page: '/trading' },
  SQUAD_SUBMISSION: { label: 'Squad submission', hint: 'Submit your final eleven', page: '/lineup' },
  SIMULATION: { label: 'Tournament', hint: 'Matches are being played live', page: '/tournament' },
  DONE: { label: 'Finished', hint: 'The room is finished', page: '/tournament' },
};

/** Rooms this tab closed itself (its admin already got the result). */
const closedHere = new Set<string>();

/** Call before closing a room from this tab, so the closed-room notice is not shown twice. */
export function noteRoomClosedHere(roomId: string) {
  closedHere.add(roomId);
}

/** Phases that start something live once the room's managers have arrived on their screen. */
const ARRIVAL_PHASES: RoomPhase[] = ['AUCTION', 'SIMULATION'];

export interface RoomPhaseOptions {
  /**
   * The phases this page is the screen for. In any other phase the page moves to that phase's
   * screen: when the phase changes (everyone at once), and on load or after a reconnect unless
   * the phase is in `stayIn`. Without it the page never moves on its own.
   */
  pagePhases?: RoomPhase[];
  /** Phases in which the page may be opened and stay open though it is not their screen ('all': any). */
  stayIn?: RoomPhase[] | 'all';
  /** The page has loaded its data: on the screen of the auction or the tournament it tells the server it has arrived. */
  loaded?: boolean;
}

/**
 * The room's phase as the server sees it: read once, then kept live over the socket
 * (`room:phase`) and re-read after a reconnect. The countdown runs on the server's clock
 * (the `serverNow` offset), so a refresh or a wrong local clock shows the same deadline.
 * With `pagePhases` the page follows the phase to its screen (see RoomPhaseOptions), and once
 * loaded there tells the server it has arrived (the auction's first lot and the tournament's
 * first match wait for the room's managers). When the room is closed (deleted), the page leaves
 * for the dashboard.
 */
export function useRoomPhase(code: string, roomId?: string | null, options: RoomPhaseOptions = {}) {
  const [state, setState] = useState<RoomPhaseState | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [arrivals, setArrivals] = useState<ArrivalStatus | null>(null);
  const [connection, setConnection] = useState(0);
  const [, setTick] = useState(0);
  const router = useRouter();
  const notify = useNotification();
  const { pagePhases, stayIn, loaded = false } = options;
  // The phase this page last saw (null: none yet, or re-read after a reconnect).
  const seenPhase = useRef<RoomPhase | null>(null);
  const arrivedFor = useRef<string | null>(null);
  // Latest handler in a ref, so the socket subscription does not restart on every render.
  const onRoomClosed = useRef<(closedId: string) => void>(() => undefined);
  onRoomClosed.current = (closedId: string) => {
    if (!closedHere.has(closedId)) notify.info('Room Closed', 'The administrator closed this room. It no longer exists.');
    router.replace('/dashboard');
  };

  useEffect(() => {
    if (!code) return;
    let active = true;
    const apply = (next: RoomPhaseState) => {
      if (!active) return;
      setClockOffset(Date.parse(next.serverNow) - Date.now());
      setState(next);
    };
    const load = () =>
      fetch(`/api/rooms/${code}/phase`)
        .then((res) => res.json())
        .then((json) => {
          if (json.success) apply(json.phase);
        })
        .catch(() => {});

    load();
    if (!roomId) {
      return () => {
        active = false;
      };
    }

    const socket = getClientSocket();
    const onConnect = () => {
      socket.emit('join_room', { roomId });
      // Back after a reconnect: the phase is re-read as on load, and the page says again that it
      // has arrived (the server may be waiting for it).
      seenPhase.current = null;
      arrivedFor.current = null;
      setConnection((n) => n + 1);
      load();
    };
    const onPhase = (next: RoomPhaseState) => {
      if (next.roomId === roomId) apply(next);
    };
    const onClosed = (data: { roomId: string }) => {
      if (data?.roomId === roomId) onRoomClosed.current(roomId);
    };
    const onArrivals = (next: ArrivalStatus) => {
      if (next?.roomId === roomId) setArrivals(next.done ? null : next);
    };
    if (socket.connected) socket.emit('join_room', { roomId });
    socket.on('connect', onConnect);
    socket.on('room:phase', onPhase);
    socket.on('room:closed', onClosed);
    socket.on('room:arrivals', onArrivals);
    return () => {
      active = false;
      socket.off('connect', onConnect);
      socket.off('room:phase', onPhase);
      socket.off('room:closed', onClosed);
      socket.off('room:arrivals', onArrivals);
    };
  }, [code, roomId]);

  // Follow the phase to its screen: on a change everyone moves; on load (or after a reconnect)
  // only a page that may not stay open in this phase. A finished room moves nobody.
  const phaseNow = state?.phase ?? null;
  useEffect(() => {
    if (!phaseNow || !pagePhases) return;
    const before = seenPhase.current;
    seenPhase.current = phaseNow;
    if (pagePhases.includes(phaseNow) || phaseNow === 'DONE') return;
    const changed = before !== null && before !== phaseNow;
    const mayStay = stayIn === 'all' || Boolean(stayIn?.includes(phaseNow));
    if (changed || !mayStay) router.replace(`/rooms/${code}${PHASES[phaseNow].page}`);
    // pagePhases/stayIn are fixed per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseNow, code, connection]);

  // Loaded on the auction's or the tournament's screen: this team has arrived.
  useEffect(() => {
    if (!roomId || !loaded || !phaseNow || !pagePhases?.includes(phaseNow) || !ARRIVAL_PHASES.includes(phaseNow)) return;
    const socket = getClientSocket();
    const key = `${phaseNow}|${connection}`;
    if (arrivedFor.current === key || !socket.connected) return;
    arrivedFor.current = key;
    socket.emit('room:arrived', { roomId, phase: phaseNow });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, loaded, phaseNow, connection]);

  useEffect(() => {
    if (!state?.phaseEndsAt) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [state?.phaseEndsAt]);

  const remainingSeconds = state?.phaseEndsAt
    ? Math.max(0, Math.ceil((Date.parse(state.phaseEndsAt) - (Date.now() + clockOffset)) / 1000))
    : null;
  /** Milliseconds to add to Date.now() for the server's clock. */
  return { phase: state, remainingSeconds, clockOffset, arrivals: arrivals && arrivals.phase === phaseNow ? arrivals : null };
}

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

interface PhaseBannerViewProps {
  code: string;
  phase: RoomPhaseState | null;
  remainingSeconds: number | null;
  /** The room is waiting for its managers to arrive on this screen. */
  arrivals?: ArrivalStatus | null;
  /** Phases this page is for; in any other phase the banner links to the right page. */
  pagePhases?: RoomPhase[];
  className?: string;
}

/** Shows the room's current phase and, when it ends on a timer, how long is left. */
export function PhaseBannerView({ code, phase, remainingSeconds, arrivals = null, pagePhases = [], className = '' }: PhaseBannerViewProps) {
  if (!phase) return null;
  const info = PHASES[phase.phase];
  const elsewhere = !pagePhases.includes(phase.phase);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-ink text-white px-4 sm:px-6 lg:px-8 py-2.5 border-b border-white/10 ${className}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <span className="relative flex w-2 h-2 shrink-0">
          <span className="absolute inset-0 rounded-full bg-signal opacity-60 animate-ping" />
          <span className="relative w-2 h-2 rounded-full bg-signal" />
        </span>
        <span className="font-cond text-sm font-bold uppercase tracking-[0.14em]">{info.label}</span>
        <span className="text-xs text-white/55">{info.hint}</span>
      </div>
      <div className="flex items-center gap-4">
        {arrivals && (
          <span className="font-cond text-xs font-bold uppercase tracking-[0.12em] text-signal" title="Starts when every manager online is here">
            Waiting for managers · {arrivals.arrived}/{arrivals.expected}
          </span>
        )}
        {remainingSeconds !== null && (
          <span className="flex items-center gap-1.5 font-display text-xl leading-none tracking-wide" title="Time left in this phase">
            <Clock className="h-3.5 w-3.5 text-white/50" />
            {formatClock(remainingSeconds)}
          </span>
        )}
        {elsewhere && (
          <Link
            href={`/rooms/${code}${info.page}`}
            className="font-cond text-xs font-bold uppercase tracking-[0.12em] text-signal hover:text-white transition-colors"
          >
            Go to {info.label.toLowerCase()} →
          </Link>
        )}
      </div>
    </div>
  );
}

interface PhaseBannerProps {
  code: string;
  roomId?: string | null;
  pagePhases?: RoomPhase[];
  /** See RoomPhaseOptions.stayIn. */
  stayIn?: RoomPhase[] | 'all';
  className?: string;
}

/**
 * The phase banner with its own live phase state (pages that need the phase use the hook). With
 * pagePhases the page follows the phase to its screen.
 */
export default function PhaseBanner({ code, roomId, pagePhases, stayIn, className }: PhaseBannerProps) {
  const { phase, remainingSeconds, arrivals } = useRoomPhase(code, roomId, { pagePhases, stayIn });
  return (
    <PhaseBannerView
      code={code}
      phase={phase}
      remainingSeconds={remainingSeconds}
      arrivals={arrivals}
      pagePhases={pagePhases}
      className={className}
    />
  );
}
