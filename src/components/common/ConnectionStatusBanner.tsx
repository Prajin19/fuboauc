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
          ? 'bg-arena-gold/10 border border-arena-gold/40 text-arena-gold'
          : status === 'disconnected'
          ? 'bg-arena-rose/10 border border-arena-rose/40 text-arena-rose'
          : status === 'restoring'
          ? 'bg-arena-cyan/10 border border-arena-cyan/40 text-arena-cyan'
          : 'bg-arena-green/10 border border-arena-green/40 text-arena-green animate-pulse'
      }`}
    >
      {status === 'reconnecting' && (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-arena-gold shrink-0" />
          <span>
            Connection lost. Reconnecting...
            {reconnectAttempt > 0 && ` (Attempt ${reconnectAttempt}/${maxAttempts})`}
          </span>
        </>
      )}

      {status === 'disconnected' && (
        <>
          <WifiOff className="w-3.5 h-3.5 text-arena-rose shrink-0" />
          <span>Connection lost. Network unavailable.</span>
          {onReconnect && (
            <button
              onClick={onReconnect}
              type="button"
              className="ml-1.5 px-2 py-0.5 rounded-full bg-arena-rose/80 hover:opacity-80 text-ink text-[11px] font-semibold flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Now
            </button>
          )}
        </>
      )}

      {status === 'restoring' && (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-arena-cyan shrink-0" />
          <span>Reconnected. Synchronizing arena state...</span>
        </>
      )}

      {status === 'connected' && showConnectedBadge && (
        <>
          <CheckCircle2 className="w-3.5 h-3.5 text-arena-green shrink-0" />
          <span>Connected. Arena state up to date.</span>
        </>
      )}
    </div>
  );
}
