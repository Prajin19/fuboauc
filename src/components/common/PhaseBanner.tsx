'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Clock } from '@/components/icons';
import { getClientSocket } from '@/lib/socket-client';
import { useNotification } from '@/components/common/NotificationContext';
import type { RoomPhase, RoomPhaseState } from '@/modules/rooms/room-phase.service';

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

/**
 * The room's phase as the server sees it: read once, then kept live over the socket
 * (`room:phase`) and re-read after a reconnect. The countdown runs on the server's clock
 * (the `serverNow` offset), so a refresh or a wrong local clock shows the same deadline.
 * When the room is closed (deleted), the page leaves for the dashboard.
 */
export function useRoomPhase(code: string, roomId?: string | null) {
  const [state, setState] = useState<RoomPhaseState | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [, setTick] = useState(0);
  const router = useRouter();
  const notify = useNotification();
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
      load();
    };
    const onPhase = (next: RoomPhaseState) => {
      if (next.roomId === roomId) apply(next);
    };
    const onClosed = (data: { roomId: string }) => {
      if (data?.roomId === roomId) onRoomClosed.current(roomId);
    };
    if (socket.connected) socket.emit('join_room', { roomId });
    socket.on('connect', onConnect);
    socket.on('room:phase', onPhase);
    socket.on('room:closed', onClosed);
    return () => {
      active = false;
      socket.off('connect', onConnect);
      socket.off('room:phase', onPhase);
      socket.off('room:closed', onClosed);
    };
  }, [code, roomId]);

  useEffect(() => {
    if (!state?.phaseEndsAt) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [state?.phaseEndsAt]);

  const remainingSeconds = state?.phaseEndsAt
    ? Math.max(0, Math.ceil((Date.parse(state.phaseEndsAt) - (Date.now() + clockOffset)) / 1000))
    : null;
  return { phase: state, remainingSeconds };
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
  /** Phases this page is for; in any other phase the banner links to the right page. */
  pagePhases?: RoomPhase[];
  className?: string;
}

/** Shows the room's current phase and, when it ends on a timer, how long is left. */
export function PhaseBannerView({ code, phase, remainingSeconds, pagePhases = [], className = '' }: PhaseBannerViewProps) {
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
          <span className="absolute inset-0 rounded-full bg-[#4ade80] opacity-60 animate-ping" />
          <span className="relative w-2 h-2 rounded-full bg-[#4ade80]" />
        </span>
        <span className="font-cond text-sm font-bold uppercase tracking-[0.14em]">{info.label}</span>
        <span className="text-xs text-white/55">{info.hint}</span>
      </div>
      <div className="flex items-center gap-4">
        {remainingSeconds !== null && (
          <span className="flex items-center gap-1.5 font-display text-xl leading-none tracking-wide" title="Time left in this phase">
            <Clock className="h-3.5 w-3.5 text-white/50" />
            {formatClock(remainingSeconds)}
          </span>
        )}
        {elsewhere && (
          <Link
            href={`/rooms/${code}${info.page}`}
            className="font-cond text-xs font-bold uppercase tracking-[0.12em] text-[#4ade80] hover:text-white transition-colors"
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
  className?: string;
}

/** The phase banner with its own live phase state (pages that need the phase use the hook). */
export default function PhaseBanner({ code, roomId, pagePhases, className }: PhaseBannerProps) {
  const { phase, remainingSeconds } = useRoomPhase(code, roomId);
  return (
    <PhaseBannerView
      code={code}
      phase={phase}
      remainingSeconds={remainingSeconds}
      pagePhases={pagePhases}
      className={className}
    />
  );
}
