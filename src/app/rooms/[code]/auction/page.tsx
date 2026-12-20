'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Socket } from 'socket.io-client';
import { getClientSocket } from '@/lib/socket-client';
import { ArrowLeft, ArrowRight, ChevronDown, Close, Check, Alert, Retry, Gavel, Play, Pause, Skip, SoundOn, SoundOff, Chat } from '@/components/icons';
import RoomChatDrawer from '@/components/chat/RoomChatDrawer';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import ConnectionStatusBanner, { ConnectionStatus } from '@/components/common/ConnectionStatusBanner';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { PhaseBannerView, useRoomPhase } from '@/components/common/PhaseBanner';
import type { AuctionVoteStatus, VoteKind } from '@/server/socket/auction-votes';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import { AuctionSnapshot, CurrentLotInfo } from '@/modules/auction/types';
import { POSITION_TO_GROUP } from '@/modules/players/types';
/**
 * National flags: flag-icons' flags/4x3/<code>.svg files, bundled locally and used as a plain
 * background image (not the package's "fi" classes, which size a 4:3 box).
 */
const flagSvgs: { keys(): string[]; (key: string): any } = (require as any).context('flag-icons/flags/4x3', false, /\.svg$/);

function flagImageUrl(code: string | null | undefined): string | null {
  if (!code || !/^[a-z]{2}(-[a-z]{3})?$/.test(code)) return null;
  const key = `./${code}.svg`;
  if (!flagSvgs.keys().includes(key)) return null;
  const asset = flagSvgs(key);
  const image = asset?.default ?? asset;
  return typeof image === 'string' ? image : image?.src ?? null;
}

/**
 * The player's national flag behind the lot card's right side, fading out to the left, under a
 * light scrim. Fixed colours (no club theme token); the card's content stays above both layers.
 */
const LOT_FLAG_AREA: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  width: '58%',
  height: '100%',
  pointerEvents: 'none',
  zIndex: 0,
};
const lotFlagStyle = (url: string): React.CSSProperties => ({
  ...LOT_FLAG_AREA,
  backgroundImage: `url("${url}")`,
  backgroundSize: 'cover',
  backgroundPosition: 'center',
  backgroundRepeat: 'no-repeat',
  // 0.5, not 0.65: at 0.65 the name and the prices became hard to read over light flags (Argentina's
  // white stripe took the player name to 2.3:1).
  opacity: 0.5,
  maskImage: 'linear-gradient(to left, #000 35%, transparent 100%)',
  WebkitMaskImage: 'linear-gradient(to left, #000 35%, transparent 100%)',
});
const LOT_FLAG_SCRIM: React.CSSProperties = {
  ...LOT_FLAG_AREA,
  background: 'linear-gradient(to right, rgba(0,0,0,0.25), transparent 70%)',
};
/** On the player's name and the prices while a flag is behind them. */
const LOT_TEXT_SHADOW: React.CSSProperties = { textShadow: '0 1px 6px rgba(0,0,0,0.35)' };

export default function LiveAuctionArenaPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params.code as string)?.toUpperCase();

  const [snapshot, setSnapshot] = useState<AuctionSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [bidError, setBidError] = useState<string | null>(null);
  const [bidSuccessMessage, setBidSuccessMessage] = useState<string | null>(null);
  const [isSubmittingBid, setIsSubmittingBid] = useState<boolean>(false);
  const [customBidAmount, setCustomBidAmount] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'bids' | 'scoreboard' | 'activity'>('bids');
  const [antiSnipingAlert, setAntiSnipingAlert] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [showChatDrawer, setShowChatDrawer] = useState<boolean>(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserTeam, setCurrentUserTeam] = useState<any | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [expandedTeamId, setExpandedTeamId] = useState<string | null>(null);
  const [votes, setVotes] = useState<AuctionVoteStatus | null>(null);
  // The room's phase; before the auction its deadline is the start countdown.
  // This page is the auction's screen (and the lobby's start countdown): it follows the phase, and
  // once loaded tells the server it has arrived (bidding on the first player waits for that).
  const {
    phase: roomPhase,
    remainingSeconds: phaseSecondsLeft,
    arrivals,
  } = useRoomPhase(code, snapshot?.roomId, { pagePhases: ['LOBBY', 'AUCTION'], loaded: !loading && Boolean(snapshot) });
  const notify = useNotification();
  const confirm = useConfirm();

  const toggleTeamExpand = (teamId: string) => {
    setExpandedTeamId((prev) => (prev === teamId ? null : teamId));
  };

  // Real-time Countdown State
  const [displaySeconds, setDisplaySeconds] = useState<number>(30);
  const [isUrgent, setIsUrgent] = useState<boolean>(false);

  // Network connection indicator state
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connected');
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);

  // Synchronized Countdown & Channel Join State
  const socketRef = useRef<Socket | null>(null);
  const roomIdRef = useRef<string | null>(null);
  const timerEndsAtRef = useRef<string | null>(null);
  const isPausedRef = useRef<boolean>(false);
  const fallbackSecondsRef = useRef<number>(30);
  // Milliseconds to add to Date.now() for the server's clock: every countdown runs on server time.
  const clockOffsetRef = useRef<number>(0);
  const noteServerNow = (serverNow?: string) => {
    if (serverNow) clockOffsetRef.current = Date.parse(serverNow) - Date.now();
  };
  // The first player is on the block but bidding opens only when the managers have arrived.
  const [lotOpening, setLotOpening] = useState<{ waiting: boolean; startsAt: string | null } | null>(null);

  const calculateRemainingSeconds = (
    endsAtStr: string | null | undefined,
    paused?: boolean,
    fallback?: number
  ) => {
    if (paused) return fallback ?? 0;
    if (!endsAtStr) return fallback ?? 0;
    const target = new Date(endsAtStr).getTime();
    const now = Date.now() + clockOffsetRef.current;
    return Math.max(0, Math.ceil((target - now) / 1000));
  };

  // Fetch initial state & setup socket
  useEffect(() => {
    let isMounted = true;

    // 1. Fetch current user from /api/auth/me or session
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.user) {
          setCurrentUserId(data.user.id);
        }
      })
      .catch(() => {});

    // 2. Connect Socket.IO
    const socket = getClientSocket();
    socketRef.current = socket;

    const joinChannels = (rid?: string) => {
      const targetId = rid || roomIdRef.current;
      if (!targetId || !socket.connected) return;
      socket.emit('auction:join', { roomId: targetId });
      socket.emit('join_room', targetId);
    };

    const restoreAuctionState = async (targetRoomId?: string) => {
      try {
        setConnectionStatus('restoring');
        const res = await fetch(`/api/rooms/${code}/auction/state`);
        const data = await res.json();
        if (data.success && data.snapshot && isMounted) {
          handleAuctionState(data.snapshot);
          joinChannels(data.snapshot.roomId);
        }
      } catch (err) {
        console.error('Failed to restore auction state after reconnect:', err);
      } finally {
        if (isMounted) {
          setConnectionStatus('connected');
          setReconnectAttempt(0);
        }
      }
    };

    const handleConnect = () => {
      joinChannels();
      if (roomIdRef.current) {
        restoreAuctionState(roomIdRef.current);
      } else {
        setConnectionStatus('connected');
        setReconnectAttempt(0);
      }
    };

    const handleDisconnect = () => {
      if (isMounted) {
        setConnectionStatus('reconnecting');
      }
    };

    const handleConnectError = () => {
      if (isMounted) {
        setConnectionStatus('reconnecting');
      }
    };

    const handleReconnectAttempt = (attempt: number) => {
      if (isMounted) {
        setConnectionStatus('reconnecting');
        setReconnectAttempt(attempt);
      }
    };

    const handleReconnect = () => {
      handleConnect();
    };

    const handleReconnectFailed = () => {
      if (isMounted) {
        setConnectionStatus('disconnected');
      }
    };

    if (socket.connected) {
      joinChannels();
    }

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.io?.on('reconnect_attempt', handleReconnectAttempt);
    socket.io?.on('reconnect', handleReconnect);
    socket.io?.on('reconnect_failed', handleReconnectFailed);

    // The user's own budget (myAffordability) depends only on the player on the block and on the
    // squads and purses: a broadcast that changes none of them (a bid) does not refetch it.
    const budgetKey = (s: AuctionSnapshot) =>
      [s.auctionStatus, s.currentLot?.lotId, s.currentLot?.status, ...s.teams.map((t) => `${t.teamId}:${t.purse}:${t.playersCount}`)].join('|');
    let budgetKeySeen: string | null = null;
    let lastSyncAt = Date.now();

    const handleAuctionState = (updatedSnapshot: AuctionSnapshot) => {
      if (!isMounted) return;
      lastSyncAt = Date.now();
      noteServerNow(updatedSnapshot.serverNow);
      setLotOpening(updatedSnapshot.lotOpening ?? null);
      roomIdRef.current = updatedSnapshot.roomId;
      timerEndsAtRef.current = updatedSnapshot.timerEndsAt;
      isPausedRef.current = updatedSnapshot.isPaused;
      fallbackSecondsRef.current = updatedSnapshot.remainingSeconds;

      const rem = calculateRemainingSeconds(
        updatedSnapshot.timerEndsAt,
        updatedSnapshot.isPaused,
        updatedSnapshot.remainingSeconds
      );
      setDisplaySeconds(rem);
      setIsUrgent(rem <= 5);

      // Room-wide broadcasts carry no per-user data (myAffordability, admin flag). Keep the
      // user's last known values instead of falling back to the full purse, and refresh them
      // shortly from the personal state endpoint.
      const isBroadcast =
        updatedSnapshot.myAffordability === null || updatedSnapshot.myAffordability === undefined;
      const key = budgetKey(updatedSnapshot);
      if (!isBroadcast) budgetKeySeen = key;
      setSnapshot((prev) => {
        if (!prev || !isBroadcast) return updatedSnapshot;
        return {
          ...updatedSnapshot,
          myAffordability: prev.myAffordability ?? updatedSnapshot.myAffordability,
          isCurrentUserAdmin: updatedSnapshot.isCurrentUserAdmin ?? prev.isCurrentUserAdmin,
        };
      });
      if (isBroadcast && key !== budgetKeySeen) schedulePersonalRefresh();
    };

    let personalRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const schedulePersonalRefresh = () => {
      if (personalRefreshTimer) clearTimeout(personalRefreshTimer);
      personalRefreshTimer = setTimeout(() => {
        personalRefreshTimer = null;
        fetch(`/api/rooms/${code}/auction/state`)
          .then((r) => r.json())
          .then((d) => {
            if (d.success && d.snapshot && isMounted) budgetKeySeen = budgetKey(d.snapshot);
            if (d.success && d.snapshot && isMounted && d.snapshot.myAffordability != null) {
              setSnapshot(d.snapshot);
            }
          })
          .catch(() => {});
      }, 400);
    };

    const handleTimerUpdated = (data: {
      remainingSeconds: number;
      timerEndsAt?: string;
      isUrgent: boolean;
    }) => {
      if (!isMounted) return;
      if (data.timerEndsAt) {
        timerEndsAtRef.current = data.timerEndsAt;
        const rem = calculateRemainingSeconds(
          data.timerEndsAt,
          isPausedRef.current,
          data.remainingSeconds
        );
        setDisplaySeconds(rem);
      } else {
        setDisplaySeconds(data.remainingSeconds);
      }
      setIsUrgent(data.isUrgent);
    };

    // The managers have arrived: bidding on the first player opens at one time for everyone, and
    // his countdown runs from it.
    const handleStartsAt = (data: { roomId: string; startsAt: string; timerEndsAt: string; serverNow: string }) => {
      if (!isMounted || (roomIdRef.current && data.roomId !== roomIdRef.current)) return;
      noteServerNow(data.serverNow);
      setLotOpening({ waiting: false, startsAt: data.startsAt });
      timerEndsAtRef.current = data.timerEndsAt;
      const rem = calculateRemainingSeconds(data.timerEndsAt, isPausedRef.current);
      setDisplaySeconds(rem);
      setIsUrgent(rem <= 5);
    };

    const handleBidUpdated = (data: any) => {
      if (!isMounted) return;
      if (data.timerEndsAt) {
        timerEndsAtRef.current = data.timerEndsAt;
        const rem = calculateRemainingSeconds(data.timerEndsAt, isPausedRef.current);
        setDisplaySeconds(rem);
        setIsUrgent(rem <= 5);
      }
      if (data.extended) {
        setAntiSnipingAlert(true);
        setTimeout(() => setAntiSnipingAlert(false), 4000);
        notify.warning('Anti-Sniping Triggered', 'Lot timer extended by anti-sniping rule.');
      }

      // Immediately sync local state so +0M disables and increments re-calculate without waiting for next full snapshot
      setSnapshot((prev) => {
        if (!prev) return prev;
        const newBid = data.bid;
        const updatedRecentBids = newBid
          ? [
              {
                id: newBid.id,
                lotId: data.lotId,
                teamId: data.winningTeamId,
                teamName: data.winningTeamName,
                userId: newBid.userId,
                username: newBid.username || 'Bidder',
                amount: data.currentPrice,
                timestamp: newBid.timestamp || new Date().toISOString(),
              },
              ...prev.recentBids.filter((b) => b.id !== newBid.id),
            ].slice(0, 10)
          : prev.recentBids;

        return {
          ...prev,
          highestBid: data.currentPrice,
          highestBidder: data.winningTeamId
            ? {
                teamId: data.winningTeamId,
                teamName: data.winningTeamName || '',
                userId: newBid?.userId || '',
                username: newBid?.username || '',
              }
            : prev.highestBidder,
          currentLot: prev.currentLot
            ? {
                ...prev.currentLot,
                currentPrice: data.currentPrice,
                currentWinningTeamId: data.winningTeamId,
                currentWinningTeamName: data.winningTeamName,
                timerEndsAt: data.timerEndsAt || prev.currentLot.timerEndsAt,
              }
            : null,
          recentBids: updatedRecentBids,
        };
      });
    };

    const handlePaused = () => {
      isPausedRef.current = true;
      notify.info('Auction Paused', 'The administrator has paused the auction timer.');
    };

    const handleResumed = () => {
      isPausedRef.current = false;
      notify.success('Auction Resumed', 'The administrator has resumed live bidding.');
    };

    const handleAuctionError = (data: { message: string }) => {
      if (!isMounted) return;
      setBidError(data.message);
      setTimeout(() => setBidError(null), 5000);
      notify.error('Auction Notice', data.message);
    };

    // Skip / stop vote counts (sent on join, on every vote and with every new lot).
    const handleVotes = (data: AuctionVoteStatus) => {
      if (!isMounted) return;
      if (roomIdRef.current && data.roomId !== roomIdRef.current) return;
      setVotes(data);
    };

    socket.on('auction:state', handleAuctionState);
    socket.on('auction:votes', handleVotes);
    socket.on('auction:timer-updated', handleTimerUpdated);
    socket.on('auction:bid-updated', handleBidUpdated);
    socket.on('auction:paused', handlePaused);
    socket.on('auction:resumed', handleResumed);
    socket.on('auction:starts-at', handleStartsAt);
    socket.on('auction:error', handleAuctionError);

    // 3. Fetch initial snapshot
    fetch(`/api/rooms/${code}/auction/state`)
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && data.snapshot) {
          if (data.currentUserId) setCurrentUserId(data.currentUserId);
          handleAuctionState(data.snapshot);
          setLoading(false);
          joinChannels(data.snapshot.roomId);
        } else {
          setError(data.error || 'Failed to load auction');
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        setError(err.message);
        setLoading(false);
      });

    // Fallback polling to guarantee sync: every 5 seconds while the socket is down. While it is
    // connected it pushes every change, so the state is fetched only after 30 s without any.
    const pollInterval = setInterval(() => {
      if (socket.connected && Date.now() - lastSyncAt < 30000) return;
      fetch(`/api/rooms/${code}/auction/state`)
        .then((r) => r.json())
        .then((d) => {
          if (d.success && d.snapshot && isMounted) {
            if (d.currentUserId) setCurrentUserId(d.currentUserId);
            handleAuctionState(d.snapshot);
          }
        })
        .catch(() => {});
    }, 5000);

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
      if (personalRefreshTimer) clearTimeout(personalRefreshTimer);
      if (roomIdRef.current) {
        socket.emit('auction:leave', { roomId: roomIdRef.current });
      }
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.io?.off('reconnect_attempt', handleReconnectAttempt);
      socket.io?.off('reconnect', handleReconnect);
      socket.io?.off('reconnect_failed', handleReconnectFailed);

      socket.off('auction:state', handleAuctionState);
      socket.off('auction:votes', handleVotes);
      socket.off('auction:timer-updated', handleTimerUpdated);
      socket.off('auction:bid-updated', handleBidUpdated);
      socket.off('auction:paused', handlePaused);
      socket.off('auction:resumed', handleResumed);
      socket.off('auction:starts-at', handleStartsAt);
      socket.off('auction:error', handleAuctionError);
    };
  }, [code]);

  // When snapshot loads or updates, join the room channel if not already joined
  useEffect(() => {
    if (snapshot?.roomId && socketRef.current?.connected) {
      socketRef.current.emit('auction:join', { roomId: snapshot.roomId });
      socketRef.current.emit('join_room', snapshot.roomId);
    }

    // Identify current user's team
    if (snapshot && currentUserId) {
      const myTeam = snapshot.teams.find((t) => t.teamId === currentUserTeam?.teamId) ||
        snapshot.teams.find((t) => t.captainUsername === currentUserId) || null;
      if (!currentUserTeam && snapshot.teams.length > 0) {
        // Query user membership directly
        fetch(`/api/rooms/${code}`)
          .then((r) => r.json())
          .then((d) => {
            if (d.success && d.room?.currentUserMembership?.teamId) {
              const tm = snapshot.teams.find((t) => t.teamId === d.room.currentUserMembership.teamId);
              if (tm) setCurrentUserTeam(tm);
            }
          })
          .catch(() => {});
      }
    }
  }, [snapshot?.roomId, currentUserId, code]);

  // Server-authoritative countdown interval using absolute lot deadline
  useEffect(() => {
    if (snapshot?.auctionStatus !== 'LOT_ACTIVE' || snapshot?.isPaused) return;

    const tick = setInterval(() => {
      if (isPausedRef.current) return;
      const remaining = calculateRemainingSeconds(
        timerEndsAtRef.current,
        false,
        fallbackSecondsRef.current
      );
      setDisplaySeconds(remaining);
      setIsUrgent(remaining <= 5);
    }, 1000);

    return () => clearInterval(tick);
  }, [snapshot?.auctionStatus, snapshot?.isPaused, snapshot?.currentLot?.lotId]);

  // Handle Quick Bids & Custom Bids
  const handlePlaceBid = async (amount: number) => {
    if (!snapshot || !snapshot.currentLot || !currentUserTeam) return;

    // Check maximum affordable bid pre-flight if affordability is present
    if (snapshot?.myAffordability) {
      const maxAllowed = snapshot.myAffordability.maxAffordableBid;
      if (amount > maxAllowed) {
        const errMsg = `Bid rejected! Your maximum affordable bid is $${maxAllowed.toFixed(2)}M. You must retain sufficient funds for your remaining squad slots.`;
        setBidError(errMsg);
        notify.error('Bid Rejected', errMsg);
        return;
      }
    }

    setIsSubmittingBid(true);
    setBidError(null);
    setBidSuccessMessage(null);

    try {
      const res = await fetch(`/api/rooms/${code}/auction/bid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: snapshot.currentLot.lotId,
          teamId: currentUserTeam.teamId,
          amount,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Bid rejected');
      }

      setBidSuccessMessage(`Bid of $${amount.toFixed(2)}M successfully accepted!`);
      notify.success('Bid Placed', `Your bid of $${amount.toFixed(2)}M was accepted!`);
      setCustomBidAmount('');
      setTimeout(() => setBidSuccessMessage(null), 3000);

      // Optimistically update snapshot for the local user immediately
      setSnapshot((prev) => {
        if (!prev || !prev.currentLot) return prev;
        return {
          ...prev,
          highestBid: amount,
          highestBidder: currentUserTeam
            ? {
                teamId: currentUserTeam.teamId,
                teamName: currentUserTeam.teamName,
                userId: currentUserId || '',
                username: '',
              }
            : prev.highestBidder,
          currentLot: {
            ...prev.currentLot,
            currentPrice: amount,
            currentWinningTeamId: currentUserTeam?.teamId || prev.currentLot.currentWinningTeamId,
            currentWinningTeamName: currentUserTeam?.teamName || prev.currentLot.currentWinningTeamName,
          },
        };
      });
    } catch (err: any) {
      setBidError(err.message);
      notify.error('Bid Rejected', err.message);
      setTimeout(() => setBidError(null), 5000);
    } finally {
      setIsSubmittingBid(false);
    }
  };

  // Admin Controls
  const handleAdminPause = async () => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/auction/pause`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to pause');
      notify.info('Auction Paused', 'Timer and bidding paused by administrator.');
    } catch (err: any) {
      notify.error('Pause Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleAdminResume = async () => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/auction/resume`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to resume');
      notify.success('Auction Resumed', 'Timer and live bidding have resumed.');
    } catch (err: any) {
      notify.error('Resume Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // Ready / Skip Player / Stop Auction are team votes: the server acts once every franchise is
  // ready, or every connected team agrees to skip or stop (vote=false withdraws this team's vote).
  const handleVote = (kind: VoteKind, vote: boolean) => {
    const roomId = snapshot?.roomId;
    if (!roomId) return;
    socketRef.current?.emit('auction:vote', { roomId, kind, vote });
  };

  const handleAdminStartNextUnsoldRound = async () => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/auction/next`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to start next unsold round');
      if (data.snapshot) setSnapshot(data.snapshot);
      notify.success('Next Round Started', 'Unsold player round has commenced!');
    } catch (err: any) {
      notify.error('Round Start Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleAdminResumeUnsoldRound = async () => {
    const unsoldCt = snapshot?.eligibleUnsoldCount || 0;
    const ok = await confirm({
      title: 'Resume Auction?',
      description: `${unsoldCt} unsold players are available for the next round. Starting this round will initialize the next set of lots and begin live bidding for the first eligible player.`,
      confirmText: 'Resume Auction',
      cancelText: 'Cancel',
      variant: 'primary',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/auction/resume-unsold`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to resume unsold round');
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      notify.success(
        'Auction Resumed',
        'The next round has started. The first unsold player is now available for bidding.'
      );
    } catch (err: any) {
      notify.error('Resume Auction Failed', err.message || 'Error resuming auction');
    } finally {
      setActionLoading(false);
    }
  };

  const handleAdminClearanceRound = async () => {
    const unsoldCt = snapshot?.eligibleUnsoldCount || 0;
    const ok = await confirm({
      title: 'Start Clearance Round?',
      description: `All ${unsoldCt} remaining unsold players will be re-offered with a starting price of $0.5M, so teams that are short of money can complete their squads. Normal bidding rules still apply.`,
      confirmText: 'Start Clearance Round',
      cancelText: 'Cancel',
      variant: 'primary',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/auction/resume-unsold`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearance: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to start clearance round');
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      notify.success('Clearance Round Started', 'Remaining unsold players are now available from $0.5M.');
    } catch (err: any) {
      notify.error('Clearance Round Failed', err.message || 'Error starting clearance round');
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-arena-dark flex flex-col items-center justify-center p-4">
        <div className="w-16 h-16 border-4 border-arena-cyan/30 border-t-arena-cyan rounded-full animate-spin mb-4" />
        <h2 className="text-xl font-bold font-display uppercase tracking-widest text-ink">
          Entering Live Auction Arena
        </h2>
        <p className="text-xs text-arena-muted mt-2">Connecting to stadium socket channels...</p>
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className="min-h-screen bg-arena-dark flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-arena-card border border-arena-cardBorder rounded-2xl p-8 text-center shadow-card-depth">
          <Alert className="w-12 h-12 text-arena-rose mx-auto mb-4" />
          <h2 className="text-xl font-bold text-ink uppercase font-display">Arena Unavailable</h2>
          <p className="text-xs text-arena-muted my-4">{error || 'Could not load auction state.'}</p>
          <Link
            href={`/rooms/${code}`}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-arena-cyan text-arena-dark font-bold text-xs uppercase"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Room Lobby
          </Link>
        </div>
      </div>
    );
  }

  const {
    roomName,
    roomStatus,
    auctionStatus,
    currentRoundNumber,
    totalRounds,
    currentLot,
    highestBid,
    highestBidder,
    teams,
    recentBids,
    recentSales,
    settings,
    isPaused,
    adminId,
  } = snapshot;

  const isAdmin = Boolean(snapshot?.isCurrentUserAdmin || (currentUserId && currentUserId === adminId));
  const canResumeUnsold = Boolean(
    snapshot?.canResumeUnsold ??
      (!currentLot &&
        (snapshot?.remainingLotsInRound === 0 || !snapshot?.remainingLotsInRound) &&
        (snapshot?.eligibleUnsoldCount || 0) > 0)
  );
  const currentLotPlayer = currentLot?.player;
  // The first player waits for the room's managers to arrive, then opens at one start time.
  const serverNowMs = Date.now() + clockOffsetRef.current;
  const opensAtMs = lotOpening?.startsAt ? Date.parse(lotOpening.startsAt) : null;
  const holding = Boolean(lotOpening && (lotOpening.waiting || (opensAtMs !== null && opensAtMs > serverNowMs)));
  const opensInSeconds = opensAtMs !== null ? Math.max(1, Math.ceil((opensAtMs - serverNowMs) / 1000)) : null;
  // No bids while the referee has paused the lot or before it opens.
  const bidsClosed = isPaused || holding;
  const lotFlag = flagImageUrl(currentLotPlayer?.nationalityCode);
  const flagText = lotFlag ? LOT_TEXT_SHADOW : undefined;
  // Before the auction: this team's ready vote and the start countdown (null when none runs).
  const readyCounted = Boolean(currentUserTeam?.teamId && votes?.ready.teamIds.includes(currentUserTeam.teamId));
  const startsInSeconds = roomPhase?.phase === 'LOBBY' ? phaseSecondsLeft : null;

  // The user's team as of the latest snapshot (currentUserTeam is resolved once, on load).
  const myTeamLive =
    (currentUserTeam && snapshot?.teams.find((t) => t.teamId === currentUserTeam.teamId)) || currentUserTeam;
  const myNeeds = myTeamLive?.squadNeeds;
  // Same eligibility as a lineup slot: goalkeepers only in goal, everyone else at a main or second position.
  const fitsPosition = (p: { primaryPosition: string; secondaryPosition?: string | null }, pos: string) =>
    pos === 'GK'
      ? p.primaryPosition === 'GK' || p.secondaryPosition === 'GK'
      : p.primaryPosition !== 'GK' && (p.primaryPosition === pos || p.secondaryPosition === pos);
  const lotFillsMyNeed =
    !!currentLotPlayer &&
    !!myNeeds &&
    !myNeeds.canFieldEleven &&
    myNeeds.missingPositions.some((pos: string) => fitsPosition(currentLotPlayer, pos));

  // Bidding calculations
  const rawMinIncrement = settings.bidIncrement || 0.5;
  const basePrice = currentLot?.basePrice || currentLotPlayer?.basePrice || 1.0;
  const currentPrice = currentLot?.currentPrice || basePrice;

  // Dynamic bidding increments based on mode and current price
  const dynamicIncrement = (() => {
    const mode = snapshot?.settings?.auctionMode;
    if (mode === 'RUSH') {
      if (currentPrice < 5.0) return 0.5;
      if (currentPrice <= 15.0) return 1.0;
      return 2.0;
    }
    if (mode === 'FINANCIAL_STRATEGY') {
      if (currentPrice < 5.0) return 0.5;
      if (currentPrice <= 15.0) return 1.0;
      return 1.5;
    }
    return rawMinIncrement;
  })();

  const minIncrement = dynamicIncrement;

  // Determine whether an accepted bid exists on the current active lot
  const hasAcceptedBid = Boolean(
    (snapshot?.highestBid !== null && snapshot?.highestBid !== undefined) ||
    snapshot?.highestBidder !== null ||
    Boolean(currentLot?.currentWinningTeamId) ||
    (recentBids && recentBids.some((b) => b.lotId === currentLot?.lotId))
  );

  const minNextBid = hasAcceptedBid
    ? Number((currentPrice + minIncrement).toFixed(2))
    : basePrice;

  const isHighestBidder =
    currentUserTeam && highestBidder?.teamId === currentUserTeam.teamId;

  // Dynamic quick-bid increment tiers consistent with mode dynamicIncrement
  const quickIncrements = [
    dynamicIncrement,
    Number((dynamicIncrement * 2).toFixed(2)),
    Number((dynamicIncrement * 5).toFixed(2)),
  ];

  // Visual Position Glow
  const categoryGlow =
    currentLotPlayer?.primaryPosition === 'GK'
      ? 'border-white'
      : currentLotPlayer && POSITION_TO_GROUP[currentLotPlayer.primaryPosition] === 'ATTACKER'
      ? 'border-signal'
      : currentLotPlayer && POSITION_TO_GROUP[currentLotPlayer.primaryPosition] === 'MIDFIELDER'
      ? 'border-arena-green'
      : 'border-white/40';

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <ConnectionStatusBanner
        status={connectionStatus}
        reconnectAttempt={reconnectAttempt}
        onReconnect={() => socketRef.current?.connect()}
      />
      {/* Top Stadium Bar: the scoreboard strip under the main bar */}
      <header className="band sticky top-14 z-40 border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href={`/rooms/${code}`}
              className="w-9 h-9 shrink-0 rounded-full border border-white/15 hover:border-white/50 text-white/60 hover:text-white flex items-center justify-center transition-colors press"
              title="Return to Room Lobby"
              aria-label="Return to Room Lobby"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-cond text-xs font-bold tracking-[0.18em] text-signal">
                  #{code}
                </span>
                {snapshot?.settings?.auctionMode === 'RUSH' && (
                  <span className="font-cond text-[11px] font-bold uppercase tracking-[0.14em] border border-white/25 text-white/80 px-2 py-0.5 rounded-full whitespace-nowrap">
                    Rush Auction
                  </span>
                )}
                {snapshot?.settings?.auctionMode === 'FINANCIAL_STRATEGY' && (
                  <span className="font-cond text-[11px] font-bold uppercase tracking-[0.14em] border border-white/25 text-white/80 px-2 py-0.5 rounded-full whitespace-nowrap">
                    Financial Strategy
                  </span>
                )}
                <h1 className="font-display text-2xl leading-none tracking-wide truncate">
                  {roomName}
                </h1>
              </div>
              <div className="flex items-center gap-2 font-cond text-xs font-semibold uppercase tracking-[0.12em] text-white/50 mt-1">
                <span className="flex items-center gap-1">
                  Round {currentRoundNumber} of {totalRounds}
                </span>
                <span className="text-white/25">/</span>
                <span>
                  {/* The lot's place in this round (lotOrder counts across the whole draw) */}
                  Lot {snapshot?.lotsInRound ? snapshot.lotsInRound - (snapshot.remainingLotsInRound ?? 0) : currentLot?.lotOrder || 0} of{' '}
                  {snapshot?.lotsInRound || settings.playersPerRound}
                </span>
              </div>
            </div>
          </div>

          {/* Status & Live Indicators */}
          <div className="flex items-center gap-2">
            {antiSnipingAlert && (
              <div className="animate-bounce bg-arena-rose text-white px-3 py-1 rounded-full font-cond text-xs font-bold uppercase tracking-[0.1em] flex items-center gap-1.5">
                ANTI-SNIPING +{settings.antiSnipingExtensionSeconds}s EXTENSION!
              </div>
            )}

            <div className="flex items-center gap-2 px-3 h-9 rounded-full border border-white/15">
              <span className="relative flex w-2 h-2">
                {auctionStatus === 'LOT_ACTIVE' && !isPaused && (
                  <span className="absolute inset-0 rounded-full bg-signal animate-ping opacity-70" />
                )}
                <span className={`relative w-2 h-2 rounded-full ${isPaused ? 'bg-white/50' : 'bg-signal'}`} />
              </span>
              <span className="font-cond text-xs font-bold uppercase tracking-[0.14em] text-white">
                {auctionStatus === 'LOT_ACTIVE'
                  ? isPaused
                    ? 'AUCTION PAUSED'
                    : 'LIVE BIDDING'
                  : auctionStatus === 'AUCTION_COMPLETED'
                  ? 'AUCTION FINISHED'
                  : auctionStatus}
              </span>
            </div>

            <button
              onClick={() => setShowChatDrawer(true)}
              className="px-3 h-9 rounded-full border border-white/15 hover:border-white/50 text-white/80 hover:text-white flex items-center gap-1.5 font-cond text-xs font-bold uppercase tracking-[0.12em] transition-colors press"
              title="Open Room Chat"
            >
              <Chat className="w-4 h-4" />
              <span className="hidden sm:inline">Room Chat</span>
            </button>

            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="w-9 h-9 rounded-full border border-white/15 hover:border-white/50 text-white/60 hover:text-white flex items-center justify-center transition-colors press"
              title={soundEnabled ? 'Mute Arena Sounds' : 'Unmute Arena Sounds'}
              aria-label={soundEnabled ? 'Mute Arena Sounds' : 'Unmute Arena Sounds'}
            >
              {soundEnabled ? <SoundOn className="w-4 h-4 text-signal" /> : <SoundOff className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Admin Floating Control Bar */}
      {isAdmin && (
        <div className="bg-pitch text-white border-b border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-8 py-2 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-cond text-xs font-bold uppercase tracking-[0.16em] text-signal">Admin Desk</span>
              <div className="flex items-center gap-3 font-cond text-xs font-semibold uppercase tracking-[0.1em] text-white/60">
                <span>Round {currentRoundNumber}</span>
                {snapshot.remainingLotsInRound !== undefined && (
                  <span>
                    Lots Left in Round: <strong className="text-white">{snapshot.remainingLotsInRound}</strong>
                  </span>
                )}
                {snapshot.eligibleUnsoldCount !== undefined && snapshot.eligibleUnsoldCount > 0 && (
                  <span className="bg-arena-rose text-white px-2 py-0.5 rounded-full">
                    Unsold Eligible: {snapshot.eligibleUnsoldCount}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {canResumeUnsold && (
                <button
                  onClick={handleAdminResumeUnsoldRound}
                  disabled={actionLoading}
                  className="px-3.5 h-8 bg-arena-green text-white font-cond font-bold text-xs uppercase tracking-[0.1em] rounded-full flex items-center gap-1.5 hover:bg-arena-green-hover transition-colors animate-pulse disabled:opacity-50 press"
                  title="Initialize and start the next round of bidding for unsold players"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>RESUME AUCTION — NEXT UNSOLD ROUND ({snapshot.eligibleUnsoldCount || 0} PLAYERS)</span>
                </button>
              )}

              {auctionStatus === 'LOT_ACTIVE' && !isPaused && (
                <button
                  onClick={handleAdminPause}
                  className="px-3.5 h-8 bg-white text-ink font-cond font-bold text-xs rounded-full uppercase tracking-[0.12em] flex items-center gap-1 hover:bg-hairline-soft press"
                >
                  <Pause className="w-3.5 h-3.5 fill-current" /> Pause
                </button>
              )}

              {isPaused && (
                <button
                  onClick={handleAdminResume}
                  className="px-3.5 h-8 bg-arena-green text-white font-cond font-bold text-xs rounded-full uppercase tracking-[0.12em] flex items-center gap-1 hover:bg-arena-green-hover press"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Resume
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Room phase and team votes */}
      <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-4 space-y-3">
        <PhaseBannerView
          code={code}
          phase={roomPhase}
          remainingSeconds={phaseSecondsLeft}
          arrivals={arrivals}
          pagePhases={['LOBBY', 'AUCTION']}
        />
        {auctionStatus !== 'READY' && auctionStatus !== 'AUCTION_COMPLETED' && (
          <div className="border-y border-hairline-soft py-2.5 text-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
            <span className="text-arena-muted max-w-3xl leading-relaxed">
              Team votes: the auction stops, or a player nobody has bid on is skipped, when every connected team
              agrees. Once every team except the highest bidder skips, the player is sold to that bidder at once (the
              bidder can press Skip too, to finish now). Teams with a full squad count as yes. A player is also sold at
              once when no other team can place a higher bid, and skipped at once when no team can afford him.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {(['skip', 'stop'] as VoteKind[]).map((kind) => {
                const tally = votes?.[kind];
                const myTeamId: string | undefined = currentUserTeam?.teamId;
                const counted = Boolean(myTeamId && tally?.teamIds.includes(myTeamId));
                const myTeamFull = Boolean(myTeamId && votes?.fullTeamIds.includes(myTeamId));
                const disabled =
                  !myTeamId || myTeamFull || (kind === 'skip' && (auctionStatus !== 'LOT_ACTIVE' || bidsClosed || !currentLot));
                const label = kind === 'skip' ? 'Skip Player' : 'Stop Auction';
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => handleVote(kind, !counted)}
                    disabled={disabled}
                    title={
                      myTeamFull
                        ? 'Your squad is full, so your team counts as yes.'
                        : counted
                        ? "Click again to withdraw your team's vote."
                        : undefined
                    }
                    className={`px-3.5 h-9 rounded-full font-cond text-xs font-bold uppercase tracking-[0.12em] flex items-center gap-1.5 border transition-colors disabled:opacity-50 press ${
                      counted
                        ? kind === 'skip'
                          ? 'bg-ink border-ink text-white'
                          : 'bg-arena-rose border-arena-rose text-white'
                        : 'bg-canvas border-hairline text-ink hover:border-ink'
                    }`}
                  >
                    {kind === 'skip' ? <Skip className="w-3.5 h-3.5" /> : <Close className="w-3.5 h-3.5" />}
                    <span>{label}</span>
                    {counted && <Check className="w-3.5 h-3.5" />}
                    <span className="font-display text-base leading-none tracking-wide">{tally ? `${tally.yes}/${tally.needed}` : '–'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Main Arena Layout */}
      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT / CENTER: Player Spotlight Card & Countdown (8 Columns) */}
        <section className="lg:col-span-8 space-y-6">
          {currentLotPlayer ? (
            <div className={`relative bg-ink text-white notch overflow-hidden border-t-4 ${categoryGlow}`} style={{ ['--notch' as string]: '22px' }}>
              <div className="band pitch-marks">
              {lotFlag && (
                <>
                  <div aria-hidden style={lotFlagStyle(lotFlag)} />
                  <div aria-hidden style={LOT_FLAG_SCRIM} />
                </>
              )}
              {/* Spotlight Header: Position & Status */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 sm:px-8 pt-5 relative z-10">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-3 py-1 rounded-full bg-white text-ink font-cond text-xs font-bold uppercase tracking-[0.14em]">
                    {currentLotPlayer.primaryPosition}
                    {currentLotPlayer.secondaryPosition ? ` / ${currentLotPlayer.secondaryPosition}` : ''}
                  </span>

                  <span className="px-3 py-1 rounded-full border border-white/20 text-white/70 font-cond text-xs font-semibold uppercase tracking-[0.14em]">
                    {currentLotPlayer.careerStatus || 'Pro Footballer'}
                  </span>

                  {currentLot?.isReintroduced && (
                    <span className="px-3 py-1 rounded-full bg-arena-rose text-white font-cond text-xs font-bold uppercase tracking-[0.14em]">
                      Reintroduced Lot
                    </span>
                  )}

                  {lotFillsMyNeed && (
                    <span className="px-3 py-1 rounded-full bg-arena-green text-white font-cond text-xs font-bold uppercase tracking-[0.14em]">
                      Fills a position you need
                    </span>
                  )}
                </div>

                {currentLotPlayer.nationality && (
                  <div className="text-right">
                    <span className="kicker block">Nationality</span>
                    <span className="font-cond text-base font-bold uppercase tracking-[0.08em]">
                      {currentLotPlayer.nationality}
                    </span>
                  </div>
                )}
              </div>

              {/* Main Card Body */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-end relative z-10 px-6 sm:px-8 pt-5 pb-6">
                {/* Player Visual Avatar */}
                <div className="sm:col-span-5 flex flex-col items-center sm:items-start">
                  <div className="w-48 h-56 sm:w-full sm:h-64 bg-pitch-2 flex items-center justify-center relative overflow-hidden group notch">
                    <PlayerPhoto
                      photoUrl={currentLotPlayer.photoUrl}
                      name={currentLotPlayer.name}
                      className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
                    >
                      <div className="font-display text-8xl text-white/25">
                        {currentLotPlayer.name
                          .split(' ')
                          .map((n) => n[0])
                          .slice(0, 2)
                          .join('')}
                      </div>
                    </PlayerPhoto>
                    {/* Big position mark, like a shirt number */}
                    <span className="absolute top-2 right-3 font-display text-5xl leading-none text-white/90 drop-shadow-[0_1px_0_rgba(0,0,0,.4)]">
                      {currentLotPlayer.primaryPosition}
                    </span>
                    {(currentLotPlayer.nationality || currentLotPlayer.age) && (
                      <div className="absolute bottom-0 inset-x-0 px-3 py-1.5 bg-ink/85 font-cond text-xs font-semibold uppercase tracking-[0.12em] text-white/75">
                        {[currentLotPlayer.nationality, currentLotPlayer.age ? `${currentLotPlayer.age} yrs` : null].filter(Boolean).join(' • ')}
                      </div>
                    )}
                  </div>
                </div>

                {/* Player Information & Stats Radar */}
                <div className="sm:col-span-7 space-y-5 min-w-0">
                  <div key={currentLotPlayer.name} className="animate-rise">
                    <h2 className="font-display text-5xl sm:text-6xl leading-[0.88] tracking-wide break-words" style={flagText}>
                      {currentLotPlayer.name}
                    </h2>
                    {currentLotPlayer.bio && (
                      <p className="text-sm text-white/55 line-clamp-2 mt-2">{currentLotPlayer.bio}</p>
                    )}
                  </div>

                  {/* Scouting Dossier (positions, biography and price only: no ratings) */}
                  {(() => {
                    const dossier: Array<[string, string, string | undefined]> = [
                      ['Best Fit', currentLotPlayer.bestFit ?? currentLotPlayer.primaryPosition, 'His best position.'],
                      ['Also plays', currentLotPlayer.secondaryPosition || 'None', 'His second position.'],
                    ];
                    if (currentLotPlayer.age) dossier.push(['Age', `${currentLotPlayer.age} yrs`, undefined]);
                    if (currentLotPlayer.nationality) dossier.push(['Nationality', currentLotPlayer.nationality, undefined]);
                    dossier.push([
                      'Catalog Price',
                      `$${currentLotPlayer.basePrice ? currentLotPlayer.basePrice.toFixed(1) : '1.0'}M`,
                      'The player’s price in the catalog. Bidding starts at the Base Auction Price below.',
                    ]);
                    return (
                      <dl className={`grid ${dossier.length % 3 === 0 ? 'grid-cols-3' : 'grid-cols-2'} border-t border-l border-white/10`}>
                        {dossier.map(([label, value, hint]) => (
                          <div key={label} className="px-3 py-2 border-r border-b border-white/10 min-w-0">
                            <dt className="kicker" title={hint}>{label}</dt>
                            <dd
                              className={`font-cond text-base font-bold truncate ${label === 'Catalog Price' ? 'text-signal' : ''}`}
                              style={label === 'Catalog Price' ? flagText : undefined}
                            >
                              {value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    );
                  })()}

                  {/* Pricing Comparison */}
                  <div className="grid grid-cols-[auto_1fr] items-end gap-6">
                    <div>
                      <span className="kicker block">
                        Base Auction Price
                      </span>
                      <span className="font-display text-3xl leading-none text-white/55" style={flagText}>
                        ${currentLot.basePrice.toFixed(2)}M
                      </span>
                      {currentLot.isReintroduced && currentLot.basePrice < currentLotPlayer.basePrice && (
                        <span className="text-[10px] text-white/45 block">Lowered for this re-offer</span>
                      )}
                    </div>

                    <div className="border-l-4 border-arena-green pl-4">
                      <span className="kicker block !text-signal">
                        Current Highest Bid
                      </span>
                      <span key={currentPrice} className="block font-display text-6xl leading-[0.85] animate-tick" style={flagText}>
                        ${currentPrice.toFixed(2)}M
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              </div>

              {/* Sale result, covering the whole card until the next player comes up */}
              {currentLot?.status === 'SOLD' && currentLot.currentWinningTeamName && (
                <div className="absolute inset-0 z-20 flex items-center justify-center p-8 bg-arena-green text-white text-center font-display uppercase text-4xl sm:text-6xl leading-[0.95] animate-fade-in">
                  {currentLotPlayer.name} is sold to {currentLot.currentWinningTeamName} for ${currentLot.currentPrice.toFixed(2)}M
                </div>
              )}
              {currentLot?.status === 'UNSOLD' && (
                <div className="absolute inset-0 z-20 flex items-center justify-center p-8 bg-arena-rose text-white text-center font-display uppercase text-4xl sm:text-6xl leading-[0.95] animate-fade-in">
                  {currentLotPlayer.name} is unsold
                </div>
              )}

              {/* Countdown Gauge & Urgency Bar */}
              <div className="relative bg-canvas text-ink">
                {/* The clock draining along the top edge */}
                <div className="absolute top-0 inset-x-0 h-1 bg-hairline-soft">
                  <div
                    className={`h-full transition-[width] duration-1000 ease-linear ${
                      isUrgent ? 'bg-arena-rose' : displaySeconds <= 15 ? 'bg-ink' : 'bg-arena-green'
                    }`}
                    style={{
                      width: holding
                        ? '100%'
                        : `${Math.max(0, Math.min(100, (displaySeconds / Math.max(1, settings.baseCountdownSeconds || 30)) * 100))}%`,
                    }}
                  />
                </div>
                <div className="px-6 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="flex items-center gap-4 w-full sm:w-auto">
                    <div
                      className={`min-w-[84px] h-14 px-3 flex items-center justify-center font-display text-5xl leading-none transition-colors ${
                        holding
                          ? 'bg-ink text-white'
                          : isUrgent
                          ? 'bg-arena-rose text-white animate-pulse'
                          : displaySeconds <= 15
                          ? 'bg-ink text-white'
                          : 'bg-arena-green text-white'
                      }`}
                    >
                      {holding ? (opensInSeconds !== null ? `${opensInSeconds}s` : '…') : `${displaySeconds}s`}
                    </div>
                    <div>
                      <span className="font-cond text-sm font-bold uppercase tracking-[0.14em] text-ink block">
                        {holding
                          ? opensInSeconds !== null
                            ? 'Bidding opens in'
                            : 'Waiting for managers'
                          : isUrgent
                          ? 'FINAL SECONDS!'
                          : 'Time Remaining'}
                      </span>
                      <span className="text-[11px] text-arena-muted">
                        {holding
                          ? opensInSeconds !== null
                            ? 'Everyone starts at the same moment'
                            : arrivals
                            ? `${arrivals.arrived} of ${arrivals.expected} managers here · starts when all are, or shortly`
                            : 'Starts when every manager online is here, or shortly'
                          : isPaused
                          ? 'Timer paused by referee'
                          : 'Server-authoritative synchronized countdown'}
                      </span>
                    </div>
                  </div>

                  {/* Highest Bidder Banner */}
                  <div className="w-full sm:w-auto flex items-center gap-3 sm:justify-end">
                    {highestBidder && <TeamCrest name={highestBidder.teamName} size={30} />}
                    <div className="text-left sm:text-right">
                      <span className="kicker block">
                        Current Leader
                      </span>
                      {highestBidder ? (
                        <span key={highestBidder.teamName} className="font-cond text-lg font-bold uppercase tracking-[0.06em] text-ink flex items-center gap-1 sm:justify-end animate-rise">
                          {highestBidder.teamName} ({highestBidder.username})
                        </span>
                      ) : (
                        <span className="text-xs text-arena-muted italic">No bids placed yet</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="dot-grid border-t-4 border-ink px-6 sm:px-12 py-14 text-center space-y-4">
              {auctionStatus === 'READY' ? (
                <>
                  <Gavel className="w-14 h-14 text-ink mx-auto opacity-30 animate-pulse" />
                  <h2 className="font-display text-4xl leading-none tracking-wide text-ink">
                    Auction Is Ready To Begin
                  </h2>
                  <p className="text-xs text-arena-muted max-w-md mx-auto">
                    {startsInSeconds !== null
                      ? 'Round 1 starts as soon as every franchise is ready, or when the countdown ends.'
                      : 'Round 1 starts as soon as every franchise is ready.'}
                  </p>
                  {roomPhase?.phase === 'LOBBY' && (
                    <div className="pt-2 flex flex-col items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleVote('ready', !readyCounted)}
                        disabled={!currentUserTeam?.teamId}
                        title={readyCounted ? "Click again to withdraw your team's ready vote." : undefined}
                        className={`h-11 px-7 font-cond font-bold text-sm rounded-full uppercase tracking-[0.12em] inline-flex items-center gap-2 border-2 transition-colors disabled:opacity-50 press ${
                          readyCounted
                            ? 'bg-transparent border-arena-green text-arena-green'
                            : 'bg-arena-green border-arena-green text-white hover:bg-arena-green-hover'
                        }`}
                      >
                        {readyCounted && <Check className="w-4 h-4" />} Ready
                      </button>
                      <span className="text-xs text-arena-muted">
                        Ready <strong className="font-cond text-ink">{votes ? `${votes.ready.yes}/${votes.ready.needed}` : '–'}</strong>
                        {startsInSeconds !== null && (
                          <>
                            {' · '}starts in <strong className="font-cond text-ink">{startsInSeconds}s</strong>
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </>
              ) : canResumeUnsold ? (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-arena-rose/20 border border-arena-rose/40 mx-auto flex items-center justify-center text-arena-rose">
                    <Retry className="w-8 h-8 animate-spin-slow" />
                  </div>
                  <div className="inline-block px-3 py-1 rounded-full font-cond text-xs font-bold uppercase tracking-[0.14em] bg-arena-rose text-white">
                    Round {currentRoundNumber} Finished • Unsold Players Pool
                  </div>
                  <h2 className="font-display text-4xl leading-none tracking-wide text-ink">
                    {snapshot?.eligibleUnsoldCount} Unsold Player{(snapshot?.eligibleUnsoldCount || 0) > 1 ? 's' : ''} Available
                  </h2>
                  <p className="text-xs text-arena-muted max-w-lg mx-auto">
                    Players with no bids return to the pool for the next round. The auction will continue until all eligible players are sold or the administrator ends the auction.
                  </p>
                  {isAdmin ? (
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <button
                        onClick={handleAdminResumeUnsoldRound}
                        disabled={actionLoading}
                        className="px-8 h-14 bg-arena-green text-white font-cond font-bold text-base uppercase tracking-[0.1em] rounded-full inline-flex items-center gap-3 hover:bg-arena-green-hover transition-colors animate-pulse disabled:opacity-50 press"
                      >
                        <Play className="w-5 h-5 fill-current" />
                        <span>RESUME AUCTION — NEXT UNSOLD ROUND ({snapshot?.eligibleUnsoldCount || 0} PLAYERS)</span>
                      </button>
                      <button
                        onClick={handleAdminClearanceRound}
                        disabled={actionLoading}
                        className="px-5 h-14 border-2 border-ink text-ink hover:bg-ink hover:text-white font-cond font-bold text-sm uppercase tracking-[0.1em] rounded-full inline-flex items-center gap-2 transition-colors disabled:opacity-50 press"
                        title="Re-offer every remaining unsold player starting at $0.5M"
                      >
                        <Retry className="w-4 h-4" /> Clearance Round — All From $0.5M
                      </button>
                    </div>
                  ) : (
                    <div className="px-4 py-2 border-l-4 border-ink bg-canvas inline-block text-sm text-ink font-semibold">
                      Waiting for administrator to start Round {currentRoundNumber + 1}...
                    </div>
                  )}
                </>
              ) : auctionStatus === 'AUCTION_COMPLETED' ? (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-arena-green/20 border border-arena-green/40 mx-auto flex items-center justify-center text-arena-green">
                    <Check className="w-8 h-8" />
                  </div>
                  <h2 className="font-display text-4xl leading-none tracking-wide text-ink">
                    Auction Completed
                  </h2>
                  <p className="text-xs text-arena-muted max-w-md mx-auto">
                    {snapshot?.endedBecauseNoTeamCanAfford
                      ? 'No team can afford any of the players left, so the auction has ended. Transitioning to trading window.'
                      : 'All scheduled rounds and lots have finished. No unsold players remain. Transitioning to trading window.'}
                  </p>
                  <div className="pt-2">
                    <Link
                      href={`/rooms/${code}/trading`}
                      className="h-12 px-7 bg-arena-green text-white font-cond font-bold text-base rounded-full uppercase tracking-[0.12em] inline-flex items-center gap-2 hover:bg-arena-green-hover transition-colors press"
                    >
                      Go to Trading Window <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <Gavel className="w-14 h-14 text-ink mx-auto opacity-30 animate-pulse" />
                  <h2 className="font-display text-4xl leading-none tracking-wide text-ink">
                    Preparing Next Lot
                  </h2>
                  <p className="text-xs text-arena-muted max-w-md mx-auto">
                    Loading player card into the spotlight...
                  </p>
                </>
              )}
            </div>
          )}

          {/* Bidding Control Panel */}
          {currentLot && auctionStatus === 'LOT_ACTIVE' && (
            <div className="border-t-4 border-ink pt-4 space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-end justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-4xl leading-none tracking-wide text-ink">
                    Place Your Bid
                  </h3>
                </div>
                {currentUserTeam ? (
                  <div className="text-xs text-arena-muted">
                    Team: <span className="font-bold text-ink">{currentUserTeam.teamName}</span> • Purse:{' '}
                    <span className="font-bold text-arena-green">${myTeamLive.purse.toFixed(2)}M</span>
                  </div>
                ) : (
                  <span className="text-xs text-arena-muted italic">
                    Spectator Mode (You are not a member of a bidding team)
                  </span>
                )}
              </div>

              {/* Bid Feedback Toasts */}
              {bidError && (
                <div className="px-3 py-2.5 border-l-4 border-arena-rose bg-arena-rose/5 text-arena-rose text-xs font-semibold flex items-center gap-2 animate-rise">
                  <Alert className="w-4 h-4 flex-shrink-0" />
                  <span>{bidError}</span>
                </div>
              )}
              {bidSuccessMessage && (
                <div className="px-3 py-2.5 border-l-4 border-arena-green bg-mint text-arena-green text-xs font-semibold flex items-center gap-2 animate-rise">
                  <Check className="w-4 h-4 flex-shrink-0" />
                  <span>{bidSuccessMessage}</span>
                </div>
              )}

              {/* Team Financial Reserve & Bid Limit Card */}
              {currentUserTeam && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 border-t border-l border-hairline-soft">
                    <div className="px-3 py-2.5 border-r border-b border-hairline-soft">
                      <span className="kicker block">Remaining Purse</span>
                      <span className="block mt-1 font-display text-2xl leading-none text-arena-green">
                        ${myTeamLive.purse.toFixed(2)}M
                      </span>
                    </div>

                    <div className="px-3 py-2.5 border-r border-b border-hairline-soft">
                      <span className="kicker block">Purchased</span>
                      <span className="block mt-1 font-display text-2xl leading-none text-ink">
                        {myTeamLive.playersCount || 0}/{settings.squadSize}
                      </span>
                    </div>

                    <div className="px-3 py-2.5 border-r border-b border-hairline-soft">
                      <span className="kicker block">Remaining Slots</span>
                      <span className="block mt-1 font-display text-2xl leading-none text-ink">
                        {Math.max(0, settings.squadSize - (myTeamLive.playersCount || 0))}
                      </span>
                    </div>

                    <div className="px-3 py-2.5 border-r border-b border-hairline-soft">
                      <span className="kicker block">Required Reserve</span>
                      <span className="block mt-1 font-display text-2xl leading-none text-arena-gold">
                        ${(snapshot?.myAffordability?.requiredReserve ?? 0).toFixed(2)}M
                      </span>
                      {(snapshot?.myAffordability?.reservedForPositions?.length ?? 0) > 0 && (
                        <span className="text-[9px] text-arena-muted block">
                          incl. {snapshot!.myAffordability!.reservedForPositions!.join(', ')}
                        </span>
                      )}
                    </div>

                    <div className="px-3 py-2.5 border-r border-b border-hairline-soft">
                      <span className="kicker block">Spendable Budget</span>
                      <span className="block mt-1 font-display text-2xl leading-none text-ink">
                        ${(snapshot?.myAffordability?.spendableBudget ?? myTeamLive.purse).toFixed(2)}M
                      </span>
                    </div>

                    <div className="px-3 py-2.5 border-r border-b border-ink bg-ink text-white">
                      <span className="kicker block !text-signal">Max Affordable Bid</span>
                      <span className="block mt-1 font-display text-2xl leading-none text-white">
                        ${(snapshot?.myAffordability?.maxAffordableBid ?? myTeamLive.purse).toFixed(2)}M
                      </span>
                    </div>
                  </div>

                  {/* Advisory / Safeguard Warning */}
                  {snapshot?.myAffordability?.warning && (
                    <div className="px-3 py-2 border-l-4 border-ink bg-arena-surface text-ink text-xs flex items-center gap-2">
                      <Alert className="w-4 h-4 flex-shrink-0 text-ink" />
                      <span>{snapshot.myAffordability.warning}</span>
                    </div>
                  )}

                  {/* Squad positions: what is still needed for a legal starting eleven */}
                  {myNeeds &&
                    (myNeeds.canFieldEleven ? (
                      <div className="px-3 py-2 border-l-4 border-arena-green bg-mint text-arena-green text-xs flex items-center gap-2">
                        <Check className="w-4 h-4 flex-shrink-0" />
                        <span>
                          Your squad can field a legal eleven ({myNeeds.formationsReady} of 12 formations).
                        </span>
                      </div>
                    ) : (
                      <div className="px-3 py-2 border-l-4 border-arena-rose bg-arena-rose/5 text-arena-rose text-xs flex items-center gap-2">
                        <Alert className="w-4 h-4 flex-shrink-0" />
                        <span>
                          Still needed for a legal eleven
                          {myNeeds.closestFormation ? ` (${myNeeds.closestFormation})` : ''}:{' '}
                          <strong className="font-black">{myNeeds.missingPositions.join(', ')}</strong>
                          {!myNeeds.completableFromPool && ' (not all of these are left in this auction)'}
                        </span>
                      </div>
                    ))}
                </div>
              )}

              {/* Quick Increment Buttons */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="kicker">
                    Quick Bid Options {hasAcceptedBid ? `(+Min: $${minIncrement}M)` : `(Opening: $${basePrice.toFixed(2)}M)`}
                  </span>
                  {hasAcceptedBid ? (
                    <span className="font-cond text-[11px] font-semibold uppercase tracking-[0.1em] text-arena-muted px-2 py-0.5 rounded-full border border-hairline-soft">
                      Opening Bid Placed (+0M Closed)
                    </span>
                  ) : (
                    <span className="font-cond text-[11px] font-bold uppercase tracking-[0.1em] text-white bg-arena-green px-2 py-0.5 rounded-full animate-pulse">
                      +0M Opening Bid Available
                    </span>
                  )}
                </div>

                <div className={`grid grid-cols-2 ${quickIncrements.length === 3 ? 'sm:grid-cols-4' : 'sm:grid-cols-3 md:grid-cols-5'} gap-3`}>
                  {/* +0M Opening Bid Button: Exact base price when no bids; globally disabled once first bid placed */}
                  {(() => {
                    const maxAllowedBid = snapshot?.myAffordability?.maxAffordableBid ?? myTeamLive?.purse ?? 0;
                    const canAffordOpening = myTeamLive && myTeamLive.purse >= basePrice && basePrice <= maxAllowedBid;
                    const isOpeningDisabled =
                      hasAcceptedBid ||
                      !currentUserTeam ||
                      isSubmittingBid ||
                      bidsClosed ||
                      isHighestBidder ||
                      !canAffordOpening;

                    return (
                      <button
                        key="opening-0m"
                        onClick={() => handlePlaceBid(basePrice)}
                        disabled={isOpeningDisabled}
                        title={
                          hasAcceptedBid
                            ? 'An opening bid has already been placed on this player. +0M is disabled.'
                            : basePrice > maxAllowedBid
                            ? `Opening price ($${basePrice.toFixed(2)}M) exceeds your maximum affordable bid ($${maxAllowedBid.toFixed(2)}M).`
                            : `Place opening bid at exact player base price ($${basePrice.toFixed(2)}M)`
                        }
                        className={`h-16 px-4 border-2 transition-colors flex flex-col items-center justify-center press ${
                          hasAcceptedBid
                            ? 'bg-arena-surface border-hairline-soft text-arena-muted cursor-not-allowed opacity-40'
                            : 'bg-canvas border-ink text-ink hover:bg-ink hover:text-white disabled:opacity-40 disabled:hover:bg-canvas disabled:hover:text-ink'
                        }`}
                      >
                        <div className="flex items-center gap-1">
                          <span className="font-display text-2xl leading-none">
                            +0M
                          </span>
                          {hasAcceptedBid && (
                            <span className="font-cond text-[11px] px-1.5 rounded-full border border-current uppercase font-bold">
                              Taken
                            </span>
                          )}
                        </div>
                        <span className="font-cond text-[11px] font-semibold opacity-60 mt-0.5">
                          {hasAcceptedBid ? 'Opening Placed' : `($${basePrice.toFixed(2)}M)`}
                        </span>
                      </button>
                    );
                  })()}

                  {/* Standard Increment Buttons */}
                  {quickIncrements.map((inc) => {
                    const referencePrice = hasAcceptedBid ? currentPrice : basePrice;
                    const targetBid = Number((referencePrice + inc).toFixed(2));
                    const maxAllowedBid = snapshot?.myAffordability?.maxAffordableBid ?? myTeamLive?.purse ?? 0;
                    const canAfford = myTeamLive && myTeamLive.purse >= targetBid && targetBid <= maxAllowedBid;

                    return (
                      <button
                        key={inc}
                        onClick={() => handlePlaceBid(targetBid)}
                        disabled={
                          !currentUserTeam ||
                          isSubmittingBid ||
                          bidsClosed ||
                          isHighestBidder ||
                          !canAfford
                        }
                        title={
                          targetBid > maxAllowedBid
                            ? `Bid of $${targetBid.toFixed(2)}M exceeds your maximum affordable bid ($${maxAllowedBid.toFixed(2)}M).`
                            : `Place bid of $${targetBid.toFixed(2)}M`
                        }
                        className="h-16 px-4 border-2 border-hairline-soft bg-canvas text-ink hover:border-ink hover:bg-ink hover:text-white transition-colors flex flex-col items-center justify-center disabled:opacity-40 disabled:hover:border-hairline-soft disabled:hover:bg-canvas disabled:hover:text-ink press"
                      >
                        <span className="font-display text-2xl leading-none">+${inc}M</span>
                        <span className="font-cond text-[11px] font-semibold opacity-60 mt-0.5">
                          (${targetBid.toFixed(2)}M)
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Bid Input */}
              <div className="pt-2 flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-arena-muted font-display text-xl">$</span>
                  <input
                    type="number"
                    step="0.1"
                    placeholder={`Custom bid (min $${minNextBid.toFixed(2)}M${
                      snapshot?.myAffordability ? `, max $${snapshot.myAffordability.maxAffordableBid.toFixed(2)}M` : ''
                    })`}
                    value={customBidAmount}
                    onChange={(e) => setCustomBidAmount(e.target.value)}
                    disabled={!currentUserTeam || isSubmittingBid || bidsClosed || isHighestBidder}
                    className="w-full h-12 pl-9 pr-4 bg-arena-surface border border-arena-cardBorder rounded-full text-ink font-cond font-semibold text-base focus:outline-none focus:border-ink disabled:opacity-50"
                  />
                </div>

                <button
                  onClick={() => {
                    const val = parseFloat(customBidAmount);
                    if (!isNaN(val)) handlePlaceBid(val);
                  }}
                  disabled={
                    !currentUserTeam ||
                    isSubmittingBid ||
                    bidsClosed ||
                    isHighestBidder ||
                    !customBidAmount ||
                    parseFloat(customBidAmount) < minNextBid
                  }
                  className="h-12 px-8 bg-arena-green text-white font-cond font-bold text-base rounded-full uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors disabled:opacity-40 flex items-center justify-center gap-2 press"
                >
                  <Gavel className="w-4 h-4" />
                  <span>Submit Bid</span>
                </button>
              </div>

              {/* Dynamic Status Notification */}
              {isHighestBidder && (
                <div className="px-3 py-2.5 border-l-4 border-arena-green bg-mint text-arena-green text-xs font-bold flex items-center gap-2">
                  <Check className="w-4 h-4" />
                  Your franchise currently holds the winning bid! Wait for competing bids.
                </div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT PANEL: Live Bids, Scoreboard, Recent Sales (4 Columns) */}
        <aside className="lg:col-span-4 space-y-6 lg:sticky lg:top-36 lg:self-start">
          {/* Panel Tab Switcher */}
          <div className="flex items-stretch border-b border-hairline-soft">
            <button
              onClick={() => setActiveTab('bids')}
              className={`relative flex-1 h-11 font-cond text-sm font-semibold uppercase tracking-[0.12em] transition-colors flex items-center justify-center gap-1.5 after:absolute after:inset-x-2 after:-bottom-px after:h-[3px] after:bg-arena-green after:origin-left after:transition-transform ${
                activeTab === 'bids'
                  ? 'text-ink after:scale-x-100'
                  : 'text-arena-muted hover:text-ink after:scale-x-0'
              }`}
            >
              Live Bids
            </button>

            <button
              onClick={() => setActiveTab('scoreboard')}
              className={`relative flex-1 h-11 font-cond text-sm font-semibold uppercase tracking-[0.12em] transition-colors flex items-center justify-center gap-1.5 after:absolute after:inset-x-2 after:-bottom-px after:h-[3px] after:bg-arena-green after:origin-left after:transition-transform ${
                activeTab === 'scoreboard'
                  ? 'text-ink after:scale-x-100'
                  : 'text-arena-muted hover:text-ink after:scale-x-0'
              }`}
            >
              Teams
            </button>

            <button
              onClick={() => setActiveTab('activity')}
              className={`relative flex-1 h-11 font-cond text-sm font-semibold uppercase tracking-[0.12em] transition-colors flex items-center justify-center gap-1.5 after:absolute after:inset-x-2 after:-bottom-px after:h-[3px] after:bg-arena-green after:origin-left after:transition-transform ${
                activeTab === 'activity'
                  ? 'text-ink after:scale-x-100'
                  : 'text-arena-muted hover:text-ink after:scale-x-0'
              }`}
            >
              Sales
            </button>
          </div>

          {/* TAB 1: Live Bids Stream */}
          {activeTab === 'bids' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b-2 border-ink pb-2">
                <span className="font-display text-2xl leading-none tracking-wide text-ink">
                  Lot Bid Log
                </span>
                <span className="kicker">
                  {recentBids.length} bids placed
                </span>
              </div>

              <div className="ledger max-h-[480px] overflow-y-auto pr-1">
                {recentBids.length > 0 ? (
                  recentBids.map((bid, idx) => (
                    <div
                      key={bid.id || idx}
                      className={`py-2.5 px-2 flex items-center justify-between transition-colors ${
                        idx === 0
                          ? 'bg-mint border-l-4 border-arena-green animate-rise'
                          : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <TeamCrest name={bid.teamName} size={24} />
                        <div>
                          <span className="text-xs font-bold text-ink block">
                            {bid.teamName}
                          </span>
                          <span className="text-[10px] text-arena-muted block">
                            by {bid.username}
                          </span>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="font-display text-2xl leading-none text-ink">
                          ${bid.amount.toFixed(2)}M
                        </span>
                        <span className="text-[10px] text-arena-muted block font-cond">
                          {new Date(bid.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-12 text-center text-xs text-arena-muted italic">
                    Waiting for opening bids on this lot...
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Franchise Scoreboard */}
          {activeTab === 'scoreboard' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b-2 border-ink pb-2">
                <span className="font-display text-2xl leading-none tracking-wide text-ink">
                  Franchise Scoreboard ({teams.length})
                </span>
                <span className="kicker">
                  Squad Limit: {settings.squadSize}
                </span>
              </div>

              <div className="ledger max-h-[500px] overflow-y-auto pr-1">
                {teams.map((tm) => {
                  const isExpanded = expandedTeamId === tm.teamId;
                  const pursePct = Math.round((tm.purse / tm.initialPurse) * 100);
                  const totalSpent = tm.totalSpent ?? (tm.purchasedPlayers ? tm.purchasedPlayers.reduce((s, p) => s + p.price, 0) : 0);
                  const purchasedList = tm.purchasedPlayers || [];

                  return (
                    <div
                      key={tm.teamId}
                      className={`transition-colors duration-200 overflow-hidden border-l-4 ${
                        isExpanded
                          ? 'bg-arena-surface border-ink'
                          : 'border-transparent hover:bg-arena-surface/60'
                      }`}
                    >
                      {/* Compact Card Header (Clickable/Tappable Target) */}
                      <button
                        type="button"
                        onClick={() => toggleTeamExpand(tm.teamId)}
                        className="w-full text-left px-3 py-3 space-y-2.5"
                        aria-expanded={isExpanded}
                        aria-label={`${tm.teamName} squad details, ${isExpanded ? 'expanded' : 'collapsed'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <TeamCrest name={tm.teamName} size={28} />
                            <div className="min-w-0">
                              <span className="font-cond text-base font-bold uppercase tracking-[0.04em] text-ink block truncate">
                                {tm.teamName}
                              </span>
                              <span className="text-[10px] text-arena-muted truncate block">
                                Capt: {tm.captainUsername}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right">
                              <span className="font-display text-xl leading-none text-arena-green">
                                ${tm.purse.toFixed(1)}M
                              </span>
                              <span className="text-[11px] text-arena-muted block font-cond">
                                {tm.playersCount}/{tm.maxSlots} players
                              </span>
                            </div>
                            <div
                              className={`p-1 transition-transform duration-200 ${
                                isExpanded ? 'rotate-180 text-ink' : 'text-arena-muted'
                              }`}
                            >
                              <ChevronDown className="w-3.5 h-3.5" />
                            </div>
                          </div>
                        </div>

                        {/* Purse meter */}
                        <div className="w-full bg-hairline-soft h-1 overflow-hidden">
                          <div
                            className="bg-arena-green h-full transition-all duration-500"
                            style={{ width: `${Math.min(100, Math.max(0, pursePct))}%` }}
                          />
                        </div>

                        {/* Positional Breakdown Badges */}
                        <div className="grid grid-cols-4 border-l border-hairline-soft font-cond text-xs font-semibold">
                          <span className="px-1.5 py-0.5 border-r border-hairline-soft text-center text-ink">
                            GK: {tm.positionCounts.GK}
                          </span>
                          <span className="px-1.5 py-0.5 border-r border-hairline-soft text-center text-ink">
                            DEF: {tm.positionCounts.DEF}
                          </span>
                          <span className="px-1.5 py-0.5 border-r border-hairline-soft text-center text-ink">
                            MID: {tm.positionCounts.MID}
                          </span>
                          <span className="px-1.5 py-0.5 border-r border-hairline-soft text-center text-ink">
                            ATT: {tm.positionCounts.ATT}
                          </span>
                        </div>
                        {tm.squadNeeds && (
                          <div
                            className={`text-[10px] font-semibold ${
                              tm.squadNeeds.canFieldEleven ? 'text-arena-green' : 'text-arena-rose'
                            }`}
                          >
                            {tm.squadNeeds.canFieldEleven
                              ? `Legal eleven ready (${tm.squadNeeds.formationsReady}/12 formations)`
                              : `Needs: ${tm.squadNeeds.missingPositions.join(', ')}`}
                          </div>
                        )}
                      </button>

                      {/* Expandable Squad Details */}
                      {isExpanded && (
                        <div className="px-3 pb-3 pt-2 border-t border-hairline-soft space-y-3 animate-fade-in">
                          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.12em] font-cond text-arena-muted pt-1">
                            <span className="flex items-center gap-1.5">
                              {tm.teamName} — Purchased Players
                            </span>
                            <span className="text-[11px] text-ink font-cond">
                              {tm.playersCount} {tm.playersCount === 1 ? 'player' : 'players'}
                            </span>
                          </div>

                          {purchasedList.length > 0 ? (
                            <div className="ledger max-h-56 overflow-y-auto pr-1">
                              {purchasedList.map((player) => {
                                const posStyle =
                                  player.positionGroup === 'GK'
                                    ? 'bg-ink text-white border-ink'
                                    : player.positionGroup === 'DEF'
                                    ? 'bg-canvas text-ink border-ink'
                                    : player.positionGroup === 'MID'
                                    ? 'bg-arena-green text-white border-arena-green'
                                    : 'bg-pitch text-white border-pitch';

                                return (
                                  <div
                                    key={player.id}
                                    className="py-1.5 flex items-center justify-between text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`w-9 text-center py-0.5 rounded-full font-cond text-[11px] font-bold border shrink-0 ${posStyle}`}
                                      >
                                        {player.primaryPosition}
                                      </span>
                                      <div className="min-w-0 truncate">
                                        <span className="font-bold text-ink block truncate">
                                          {player.name}
                                        </span>
                                        {player.nationality && (
                                          <span className="text-[10px] text-arena-muted truncate block">
                                            {player.nationality}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    <div className="text-right shrink-0 pl-2">
                                      <span className="text-xs font-black text-arena-green">
                                        ${player.price.toFixed(1)}M
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="py-5 text-center text-xs text-arena-muted italic dot-grid">
                              No players purchased yet.
                            </div>
                          )}

                          {/* Summary Statistics Footer */}
                          <div className="border-t border-hairline-soft pt-2 flex items-center justify-between font-cond text-xs font-semibold uppercase tracking-[0.06em]">
                            <div className="text-arena-muted">
                              Total: <span className="text-ink font-bold">{tm.playersCount}</span>
                            </div>
                            <div className="text-arena-muted">
                              Spent: <span className="text-ink font-bold">${totalSpent.toFixed(1)}M</span>
                            </div>
                            <div className="text-arena-muted">
                              Purse: <span className="text-arena-green font-bold">${tm.purse.toFixed(1)}M</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: Recent Activity (Sold / Unsold) */}
          {activeTab === 'activity' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b-2 border-ink pb-2">
                <span className="font-display text-2xl leading-none tracking-wide text-ink">
                  Auction Ledger
                </span>
                <span className="kicker">Recent Results</span>
              </div>

              <div className="ledger max-h-[480px] overflow-y-auto pr-1">
                {recentSales.length > 0 ? (
                  recentSales.map((sale, idx) => (
                    <div
                      key={idx}
                      className="py-2.5 flex items-center justify-between"
                    >
                      <div>
                        <span className="text-xs font-bold text-ink block">
                          {sale.playerName}
                        </span>
                        <div className="flex items-center gap-1.5 text-[10px] mt-0.5">
                          <span className="font-cond font-bold text-ink">{sale.playerPosition}</span>
                          <span>•</span>
                          {sale.isSold ? (
                            <span className="text-arena-green font-semibold">
                              Sold to {sale.teamName}
                            </span>
                          ) : (
                            <span className="text-arena-rose font-semibold">UNSOLD</span>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        <span
                          className={`font-display text-xl leading-none ${
                            sale.isSold ? 'text-arena-green' : 'text-arena-muted line-through'
                          }`}
                        >
                          ${sale.price.toFixed(2)}M
                        </span>
                        <span className="text-[10px] text-arena-muted block font-cond">
                          {new Date(sale.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-12 text-center text-xs text-arena-muted italic">
                    No lots completed yet.
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      </main>

      {/* Room Chat Drawer */}
      <RoomChatDrawer
        roomCode={code}
        roomId={snapshot?.roomId}
        isOpen={showChatDrawer}
        onClose={() => setShowChatDrawer(false)}
        currentUserId={currentUserId || undefined}
      />
    </div>
  );
}
