'use client';

import React, { useEffect, useState } from 'react';
import { Wifi, WifiOff, RefreshCw, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';

export type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected' | 'restoring';

interface ConnectionStatusBannerProps {
  status: ConnectionStatus;
  reconnectAttempt?: number;
  maxAttempts?: number;
  onReconnect?: () => void;
  className?: string;
}

export default function ConnectionStatusBanner({
  status,
  reconnectAttempt = 0,
  maxAttempts = 25,
  onReconnect,
  className = '',
}: ConnectionStatusBannerProps) {
  const [showConnectedBadge, setShowConnectedBadge] = useState<boolean>(false);
  const [hasEverDisconnected, setHasEverDisconnected] = useState<boolean>(false);

  useEffect(() => {
    if (status === 'reconnecting' || status === 'disconnected' || status === 'restoring') {
      setHasEverDisconnected(true);
      setShowConnectedBadge(false);
    } else if (status === 'connected' && hasEverDisconnected) {
      // Show "Reconnected" confirmation for 2.5s before fading
      setShowConnectedBadge(true);
      const timer = setTimeout(() => {
        setShowConnectedBadge(false);
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, [status, hasEverDisconnected]);

  // If permanently connected and not showing post-reconnect confirmation, don't render banner
  if (status === 'connected' && !showConnectedBadge) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2 rounded-full text-xs font-medium shadow-2xl backdrop-blur-md transition-all duration-300 pointer-events-auto ${className} ${
        status === 'reconnecting'
          ? 'bg-amber-950/90 border border-amber-500/40 text-amber-200'
          : status === 'disconnected'
          ? 'bg-rose-950/90 border border-rose-500/40 text-rose-200'
          : status === 'restoring'
          ? 'bg-cyan-950/90 border border-cyan-500/40 text-cyan-200'
          : 'bg-emerald-950/90 border border-emerald-500/40 text-emerald-200 animate-pulse'
      }`}
    >
      {status === 'reconnecting' && (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
          <span>
            Connection lost. Reconnecting...
            {reconnectAttempt > 0 && ` (Attempt ${reconnectAttempt}/${maxAttempts})`}
          </span>
        </>
      )}

      {status === 'disconnected' && (
        <>
          <WifiOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          <span>Connection lost. Network unavailable.</span>
          {onReconnect && (
            <button
              onClick={onReconnect}
              type="button"
              className="ml-1.5 px-2 py-0.5 rounded bg-rose-800/80 hover:bg-rose-700 text-white text-[11px] font-semibold flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Now
            </button>
          )}
        </>
      )}

      {status === 'restoring' && (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
          <span>Reconnected. Synchronizing arena state...</span>
        </>
      )}

      {status === 'connected' && showConnectedBadge && (
        <>
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Connected. Arena state up to date.</span>
        </>
      )}
    </div>
  );
}
