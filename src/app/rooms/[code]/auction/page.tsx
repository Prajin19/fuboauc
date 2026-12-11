'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Socket } from 'socket.io-client';
import { getClientSocket } from '@/lib/socket-client';
import {
  Gavel,
  Clock,
  DollarSign,
  Users,
  Shield,
  Award,
  Zap,
  TrendingUp,
  AlertTriangle,
  Play,
  Pause,
  SkipForward,
  RotateCcw,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  ArrowRight,
  Flame,
  Volume2,
  VolumeX,
  History,
  Layers,
  ChevronRight,
  ChevronDown,
  Info,
  MessageSquare,
} from 'lucide-react';
import RoomChatDrawer from '@/components/chat/RoomChatDrawer';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import ConnectionStatusBanner, { ConnectionStatus } from '@/components/common/ConnectionStatusBanner';
import { PhaseBannerView, useRoomPhase } from '@/components/common/PhaseBanner';
import type { AuctionVoteStatus, VoteKind } from '@/server/socket/auction-votes';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import { AuctionSnapshot, CurrentLotInfo } from '@/modules/auction/types';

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
  const { phase: roomPhase, remainingSeconds: phaseSecondsLeft } = useRoomPhase(code, snapshot?.roomId);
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

  const calculateRemainingSeconds = (
    endsAtStr: string | null | undefined,
    paused?: boolean,
    fallback?: number
  ) => {
    if (paused) return fallback ?? 0;
    if (!endsAtStr) return fallback ?? 0;
    const target = new Date(endsAtStr).getTime();
    const now = Date.now();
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
          <AlertTriangle className="w-12 h-12 text-arena-rose mx-auto mb-4" />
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
      ? 'border-arena-green/60'
      : currentLotPlayer?.primaryPosition === 'ST' ||
        currentLotPlayer?.primaryPosition === 'RW' ||
        currentLotPlayer?.primaryPosition === 'LW'
      ? 'border-arena-gold/60'
      : currentLotPlayer?.primaryPosition === 'CAM' ||
        currentLotPlayer?.primaryPosition === 'CM' ||
        currentLotPlayer?.primaryPosition === 'CDM'
      ? 'border-arena-purple/60'
      : 'border-arena-cyan/60';

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <ConnectionStatusBanner
        status={connectionStatus}
        reconnectAttempt={reconnectAttempt}
        onReconnect={() => socketRef.current?.connect()}
      />
      {/* Top Stadium Bar */}
      <header className="border-b border-arena-cardBorder/60 bg-arena-card/80 backdrop-blur-md sticky top-0 z-40 px-4 sm:px-8 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href={`/rooms/${code}`}
              className="p-2 rounded-lg bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-ink transition-all"
              title="Return to Room Lobby"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-arena-cyan bg-arena-dark px-2 py-0.5 rounded-full border border-arena-cyan/30">
                  #{code}
                </span>
                {snapshot?.settings?.auctionMode === 'RUSH' && (
                  <span className="text-[10px] font-black uppercase tracking-wider bg-arena-cyan/20 text-arena-cyan border border-arena-cyan/40 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    ⚡ Rush Auction
                  </span>
                )}
                {snapshot?.settings?.auctionMode === 'FINANCIAL_STRATEGY' && (
                  <span className="text-[10px] font-black uppercase tracking-wider bg-arena-gold/20 text-arena-gold border border-arena-gold/40 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    🛡️ Financial Strategy
                  </span>
                )}
                <h1 className="text-lg font-black font-display uppercase tracking-wider text-ink">
                  {roomName}
                </h1>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-arena-muted mt-0.5">
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3 text-arena-cyan" />
                  Round {currentRoundNumber} of {totalRounds}
                </span>
                <span>•</span>
                <span>Lot {currentLot?.lotOrder || 0} of {settings.playersPerRound}</span>
              </div>
            </div>
          </div>

          {/* Status & Live Indicators */}
          <div className="flex items-center gap-3">
            {antiSnipingAlert && (
              <div className="animate-bounce bg-arena-rose/20 border border-arena-rose text-arena-rose px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 fill-current" />
                ANTI-SNIPING +{settings.antiSnipingExtensionSeconds}s EXTENSION!
              </div>
            )}

            <div className="flex items-center gap-2 bg-arena-dark/90 px-3 py-1.5 rounded-full border border-arena-cardBorder text-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-arena-green animate-ping inline-block" />
              <span className="font-bold text-arena-green uppercase tracking-wider">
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
              className="px-2.5 py-1.5 rounded-full bg-arena-surface hover:bg-arena-cardBorder text-arena-cyan hover:text-ink flex items-center gap-1.5 text-xs font-bold border border-arena-cyan/30 transition-colors"
              title="Open Room Chat"
            >
              <MessageSquare className="w-4 h-4" />
              <span className="hidden sm:inline">Room Chat</span>
            </button>

            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="p-2 rounded-full bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-ink"
              title={soundEnabled ? 'Mute Arena Sounds' : 'Unmute Arena Sounds'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-arena-cyan" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Admin Floating Control Bar */}
      {isAdmin && (
        <div className="bg-arena-surface/90 border-b border-arena-cyan/30 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-3 max-w-7xl mx-auto rounded-b-xl backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 text-arena-cyan font-bold uppercase tracking-wider">
              <Shield className="w-4 h-4" />
              <span>Admin Desk</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-arena-muted">
              <span className="bg-arena-dark px-2 py-0.5 rounded border border-arena-cardBorder">
                Round {currentRoundNumber}
              </span>
              {snapshot.remainingLotsInRound !== undefined && (
                <span className="bg-arena-dark px-2 py-0.5 rounded border border-arena-cardBorder text-arena-muted">
                  Lots Left in Round: <strong className="text-ink">{snapshot.remainingLotsInRound}</strong>
                </span>
              )}
              {snapshot.eligibleUnsoldCount !== undefined && snapshot.eligibleUnsoldCount > 0 && (
                <span className="bg-arena-rose/20 text-arena-rose border border-arena-rose/30 px-2 py-0.5 rounded font-bold">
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
                className="px-3.5 py-1.5 bg-arena-green text-arena-dark font-black text-xs uppercase tracking-wider rounded-full flex items-center gap-1.5 hover:brightness-110 active:scale-95 transition-all animate-pulse disabled:opacity-50"
                title="Initialize and start the next round of bidding for unsold players"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>RESUME AUCTION — NEXT UNSOLD ROUND ({snapshot.eligibleUnsoldCount || 0} PLAYERS)</span>
              </button>
            )}

            {auctionStatus === 'LOT_ACTIVE' && !isPaused && (
              <button
                onClick={handleAdminPause}
                className="px-3 py-1.5 bg-arena-gold text-arena-dark font-black rounded-full uppercase tracking-wider flex items-center gap-1 shadow-gold-glow hover:opacity-80"
              >
                <Pause className="w-3.5 h-3.5 fill-current" /> Pause
              </button>
            )}

            {isPaused && (
              <button
                onClick={handleAdminResume}
                className="px-3 py-1.5 bg-arena-green text-arena-dark font-black rounded-full uppercase tracking-wider flex items-center gap-1 shadow-green-glow hover:opacity-80"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Resume
              </button>
            )}
          </div>
        </div>
      )}

      {/* Room phase and team votes */}
      <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-4 space-y-3">
        <PhaseBannerView code={code} phase={roomPhase} remainingSeconds={phaseSecondsLeft} pagePhases={['LOBBY', 'AUCTION']} />
        {auctionStatus !== 'READY' && auctionStatus !== 'AUCTION_COMPLETED' && (
          <div className="bg-arena-card border border-arena-cardBorder rounded-xl px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3">
            <span className="text-arena-muted">
              Team votes: the auction stops, or a player nobody has bid on is skipped, when every connected team
              agrees. Once every team except the highest bidder skips, the player is sold to that bidder at once (the
              bidder can press Skip too, to finish now). Teams with a full squad count as yes. A player is also sold at
              once when no other team can place a higher bid, and skipped at once when no team can afford him.
            </span>
            <div className="flex items-center gap-2">
              {(['skip', 'stop'] as VoteKind[]).map((kind) => {
                const tally = votes?.[kind];
                const myTeamId: string | undefined = currentUserTeam?.teamId;
                const counted = Boolean(myTeamId && tally?.teamIds.includes(myTeamId));
                const myTeamFull = Boolean(myTeamId && votes?.fullTeamIds.includes(myTeamId));
                const disabled =
                  !myTeamId || myTeamFull || (kind === 'skip' && (auctionStatus !== 'LOT_ACTIVE' || isPaused || !currentLot));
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
                    className={`px-3 py-1.5 rounded-full font-bold uppercase tracking-wider flex items-center gap-1.5 border transition-all disabled:opacity-50 ${
                      counted
                        ? kind === 'skip'
                          ? 'bg-arena-cyan/20 border-arena-cyan text-arena-cyan'
                          : 'bg-arena-rose/20 border-arena-rose text-arena-rose'
                        : 'bg-arena-dark border-arena-cardBorder text-ink hover:border-arena-cyan'
                    }`}
                  >
                    {kind === 'skip' ? <SkipForward className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                    <span>{counted ? `${label} ✓` : label}</span>
                    <span className="font-mono">{tally ? `${tally.yes}/${tally.needed}` : '–'}</span>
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
            <div
              className={`relative bg-arena-card rounded-3xl border-2 p-6 sm:p-8 overflow-hidden transition-all duration-300 ${categoryGlow}`}
            >
              {/* Spotlight Header: Position & Status */}
              <div className="flex items-center justify-between mb-6 relative z-10">
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-arena-cyan/20 text-arena-cyan border border-arena-cyan/40">
                    {currentLotPlayer.primaryPosition}
                    {currentLotPlayer.secondaryPosition ? ` / ${currentLotPlayer.secondaryPosition}` : ''}
                  </span>

                  <span className="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-arena-surface text-arena-muted border border-arena-cardBorder">
                    {currentLotPlayer.careerStatus || 'Pro Footballer'}
                  </span>

                  {currentLot?.isReintroduced && (
                    <span className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-arena-rose/20 text-arena-rose border border-arena-rose/40">
                      ⚡ REINTRODUCED LOT
                    </span>
                  )}

                  {lotFillsMyNeed && (
                    <span className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-arena-green/20 text-arena-green border border-arena-green/40">
                      Fills a position you need
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="text-right">
                    <span className="text-[10px] text-arena-muted uppercase block font-semibold">Nationality</span>
                    <span className="text-sm font-black text-ink">
                      {currentLotPlayer.nationality}
                    </span>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-arena-dark border border-arena-cardBorder flex items-center justify-center font-black text-arena-cyan text-sm">
                    {currentLotPlayer.primaryPosition}
                  </div>
                </div>
              </div>

              {/* Main Card Body */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center relative z-10">
                {/* Player Visual Avatar */}
                <div className="sm:col-span-5 flex flex-col items-center">
                  <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-2xl bg-arena-dark border-2 border-arena-cardBorder shadow-2xl flex items-center justify-center relative overflow-hidden group">
                    <PlayerPhoto
                      photoUrl={currentLotPlayer.photoUrl}
                      name={currentLotPlayer.name}
                      className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"
                    >
                      <div className="text-6xl font-black font-display text-arena-cyan/80">
                        {currentLotPlayer.name
                          .split(' ')
                          .map((n) => n[0])
                          .slice(0, 2)
                          .join('')}
                      </div>
                    </PlayerPhoto>
                    <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-arena-dark/90 text-[10px] font-mono text-arena-muted border border-arena-cardBorder">
                      {currentLotPlayer.nationality} • {currentLotPlayer.age} yrs
                    </div>
                  </div>
                </div>

                {/* Player Information & Stats Radar */}
                <div className="sm:col-span-7 space-y-4">
                  <div>
                    <h2 className="text-2xl sm:text-4xl font-black font-display uppercase tracking-wide text-ink">
                      {currentLotPlayer.name}
                    </h2>
                    <p className="text-xs text-arena-muted line-clamp-2 mt-1">
                      {currentLotPlayer.bio || 'World class professional footballer.'}
                    </p>
                  </div>

                  {/* Scouting Dossier */}
                  <div className="grid grid-cols-3 gap-2 bg-arena-dark/60 p-3 rounded-xl border border-arena-cardBorder/60">
                    <div>
                      <span className="text-[10px] text-arena-muted block font-semibold uppercase">Position</span>
                      <span className="text-sm font-bold text-ink">{currentLotPlayer.primaryPosition}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-arena-muted block font-semibold uppercase">Age</span>
                      <span className="text-sm font-bold text-ink">{currentLotPlayer.age ? `${currentLotPlayer.age} yrs` : '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-arena-muted block font-semibold uppercase">Nationality</span>
                      <span className="text-sm font-bold text-ink">{currentLotPlayer.nationality}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-arena-muted block font-semibold uppercase">Secondary</span>
                      <span className="text-sm font-bold text-ink">{currentLotPlayer.secondaryPosition || 'None'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-arena-muted block font-semibold uppercase">Active Era</span>
                      <span className="text-sm font-bold text-ink">{currentLotPlayer.activeYears || 'Active'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-arena-muted block font-semibold uppercase" title="The player's price in the catalog. Bidding starts at the Base Auction Price below.">Catalog Price</span>
                      <span className="text-sm font-bold text-arena-green">${currentLotPlayer.basePrice ? currentLotPlayer.basePrice.toFixed(1) : '1.0'}M</span>
                    </div>
                  </div>

                  {/* Pricing Comparison */}
                  <div className="grid grid-cols-2 gap-4 pt-2">
                    <div className="bg-arena-surface/80 p-3 rounded-xl border border-arena-cardBorder">
                      <span className="text-[10px] text-arena-muted uppercase block font-semibold">
                        Base Auction Price
                      </span>
                      <span className="text-lg font-bold text-arena-muted">
                        ${currentLot.basePrice.toFixed(2)}M
                      </span>
                      {currentLot.isReintroduced && currentLot.basePrice < currentLotPlayer.basePrice && (
                        <span className="text-[10px] text-arena-muted block">Lowered for this re-offer</span>
                      )}
                    </div>

                    <div className="bg-arena-cyan/10 p-3 rounded-xl border border-arena-cyan/40">
                      <span className="text-[10px] text-arena-cyan uppercase block font-bold">
                        Current Highest Bid
                      </span>
                      <span className="text-2xl font-black font-display text-ink">
                        ${currentPrice.toFixed(2)}M
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Sale result, covering the whole card until the next player comes up */}
              {currentLot?.status === 'SOLD' && currentLot.currentWinningTeamName && (
                <div className="absolute inset-0 z-20 flex items-center justify-center p-8 bg-arena-green text-arena-dark text-center font-display uppercase text-3xl sm:text-5xl leading-tight">
                  {currentLotPlayer.name} is sold to {currentLot.currentWinningTeamName} for ${currentLot.currentPrice.toFixed(2)}M
                </div>
              )}
              {currentLot?.status === 'UNSOLD' && (
                <div className="absolute inset-0 z-20 flex items-center justify-center p-8 bg-arena-rose text-arena-dark text-center font-display uppercase text-3xl sm:text-5xl leading-tight">
                  {currentLotPlayer.name} is unsold
                </div>
              )}

              {/* Countdown Gauge & Urgency Bar */}
              <div className="mt-8 pt-6 border-t border-arena-cardBorder/60 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <div
                    className={`w-14 h-14 rounded-2xl flex items-center justify-center font-black font-display text-2xl border-2 transition-all ${
                      isUrgent
                        ? 'bg-arena-rose text-white border-white animate-pulse'
                        : displaySeconds <= 15
                        ? 'bg-arena-gold text-arena-dark border-arena-gold'
                        : 'bg-arena-green text-arena-dark border-arena-green shadow-green-glow'
                    }`}
                  >
                    {displaySeconds}s
                  </div>
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink block">
                      {isUrgent ? 'FINAL SECONDS!' : 'Time Remaining'}
                    </span>
                    <span className="text-[11px] text-arena-muted">
                      {isPaused ? 'Timer paused by referee' : 'Server-authoritative synchronized countdown'}
                    </span>
                  </div>
                </div>

                {/* Highest Bidder Banner */}
                <div className="w-full sm:w-auto text-left sm:text-right bg-arena-dark/70 px-4 py-2 rounded-xl border border-arena-cardBorder">
                  <span className="text-[10px] text-arena-muted uppercase block font-semibold">
                    Current Leader
                  </span>
                  {highestBidder ? (
                    <span className="text-sm font-bold text-arena-cyan flex items-center gap-1 sm:justify-end">
                      <Award className="w-4 h-4 text-arena-gold" />
                      {highestBidder.teamName} ({highestBidder.username})
                    </span>
                  ) : (
                    <span className="text-xs text-arena-muted italic">No bids placed yet</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-arena-card border border-arena-cardBorder rounded-3xl p-12 text-center shadow-card-depth space-y-4">
              {auctionStatus === 'READY' ? (
                <>
                  <Gavel className="w-16 h-16 text-arena-cyan mx-auto opacity-40 animate-pulse" />
                  <h2 className="text-2xl font-bold font-display uppercase tracking-wider text-ink">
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
                        className={`px-6 py-2.5 font-black rounded-full uppercase tracking-wider inline-flex items-center gap-2 border transition-all disabled:opacity-50 ${
                          readyCounted
                            ? 'bg-arena-green/20 border-arena-green text-arena-green'
                            : 'bg-arena-green border-arena-green text-arena-dark shadow-green-glow hover:opacity-80'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4" /> {readyCounted ? 'Ready ✓' : 'Ready'}
                      </button>
                      <span className="text-xs text-arena-muted">
                        Ready <strong className="font-mono text-ink">{votes ? `${votes.ready.yes}/${votes.ready.needed}` : '–'}</strong>
                        {startsInSeconds !== null && (
                          <>
                            {' · '}starts in <strong className="font-mono text-ink">{startsInSeconds}s</strong>
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </>
              ) : canResumeUnsold ? (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-arena-rose/20 border border-arena-rose/40 mx-auto flex items-center justify-center text-arena-rose">
                    <RotateCcw className="w-8 h-8 animate-spin-slow" />
                  </div>
                  <div className="inline-block px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-arena-rose/20 text-arena-rose border border-arena-rose/40">
                    Round {currentRoundNumber} Finished • Unsold Players Pool
                  </div>
                  <h2 className="text-2xl font-bold font-display uppercase tracking-wider text-ink">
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
                        className="px-8 py-4 bg-arena-green text-arena-dark font-black text-sm uppercase tracking-wider rounded-full inline-flex items-center gap-3 hover:brightness-110 active:scale-95 transition-all animate-pulse disabled:opacity-50"
                      >
                        <Play className="w-5 h-5 fill-current" />
                        <span>RESUME AUCTION — NEXT UNSOLD ROUND ({snapshot?.eligibleUnsoldCount || 0} PLAYERS)</span>
                      </button>
                      <button
                        onClick={handleAdminClearanceRound}
                        disabled={actionLoading}
                        className="px-5 py-4 bg-arena-gold/20 border border-arena-gold/50 text-arena-gold hover:bg-arena-gold hover:text-arena-dark font-bold text-xs uppercase tracking-wider rounded-full inline-flex items-center gap-2 transition-all disabled:opacity-50"
                        title="Re-offer every remaining unsold player starting at $0.5M"
                      >
                        <RotateCcw className="w-4 h-4" /> Clearance Round — All From $0.5M
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 bg-arena-dark/70 rounded-xl border border-arena-cardBorder inline-block text-xs text-arena-gold font-semibold">
                      Waiting for administrator to start Round {currentRoundNumber + 1}...
                    </div>
                  )}
                </>
              ) : auctionStatus === 'AUCTION_COMPLETED' ? (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-arena-green/20 border border-arena-green/40 mx-auto flex items-center justify-center text-arena-green">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h2 className="text-2xl font-bold font-display uppercase tracking-wider text-ink">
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
                      className="px-6 py-3 bg-arena-green text-arena-dark font-black rounded-full uppercase tracking-wider inline-flex items-center gap-2 shadow-green-glow hover:opacity-80 transition-all"
                    >
                      Go to Trading Window <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <Gavel className="w-16 h-16 text-arena-cyan mx-auto opacity-40 animate-pulse" />
                  <h2 className="text-2xl font-bold font-display uppercase tracking-wider text-ink">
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
            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 shadow-card-depth space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-arena-cardBorder pb-3">
                <div className="flex items-center gap-2">
                  <DollarSign className="w-5 h-5 text-arena-cyan" />
                  <h3 className="text-sm font-bold uppercase tracking-wider text-ink">
                    Place Your Bid
                  </h3>
                </div>
                {currentUserTeam ? (
                  <div className="text-xs text-arena-muted">
                    Team: <span className="font-bold text-ink">{currentUserTeam.teamName}</span> • Purse:{' '}
                    <span className="font-bold text-arena-green">${myTeamLive.purse.toFixed(2)}M</span>
                  </div>
                ) : (
                  <span className="text-xs text-arena-gold italic">
                    Spectator Mode (You are not a member of a bidding team)
                  </span>
                )}
              </div>

              {/* Bid Feedback Toasts */}
              {bidError && (
                <div className="p-3 rounded-xl bg-arena-rose/10 border border-arena-rose/40 text-arena-rose text-xs font-semibold flex items-center gap-2">
                  <XCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{bidError}</span>
                </div>
              )}
              {bidSuccessMessage && (
                <div className="p-3 rounded-xl bg-arena-green/10 border border-arena-green/40 text-arena-green text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{bidSuccessMessage}</span>
                </div>
              )}

              {/* Team Financial Reserve & Bid Limit Card */}
              {currentUserTeam && (
                <div className="bg-arena-surface/80 rounded-xl p-4 border border-arena-cardBorder space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 text-center">
                    <div className="bg-arena-dark/70 p-2.5 rounded-lg border border-arena-cardBorder/60">
                      <span className="text-[10px] text-arena-muted uppercase block font-semibold">Remaining Purse</span>
                      <span className="text-sm font-black font-mono text-arena-green">
                        ${myTeamLive.purse.toFixed(2)}M
                      </span>
                    </div>

                    <div className="bg-arena-dark/70 p-2.5 rounded-lg border border-arena-cardBorder/60">
                      <span className="text-[10px] text-arena-muted uppercase block font-semibold">Purchased</span>
                      <span className="text-sm font-black font-mono text-ink">
                        {myTeamLive.playersCount || 0}/{settings.squadSize}
                      </span>
                    </div>

                    <div className="bg-arena-dark/70 p-2.5 rounded-lg border border-arena-cardBorder/60">
                      <span className="text-[10px] text-arena-muted uppercase block font-semibold">Remaining Slots</span>
                      <span className="text-sm font-black font-mono text-ink">
                        {Math.max(0, settings.squadSize - (myTeamLive.playersCount || 0))}
                      </span>
                    </div>

                    <div className="bg-arena-dark/70 p-2.5 rounded-lg border border-arena-cardBorder/60">
                      <span className="text-[10px] text-arena-muted uppercase block font-semibold">Required Reserve</span>
                      <span className="text-sm font-black font-mono text-arena-gold">
                        ${(snapshot?.myAffordability?.requiredReserve ?? 0).toFixed(2)}M
                      </span>
                      {(snapshot?.myAffordability?.reservedForPositions?.length ?? 0) > 0 && (
                        <span className="text-[9px] text-arena-muted block">
                          incl. {snapshot!.myAffordability!.reservedForPositions!.join(', ')}
                        </span>
                      )}
                    </div>

                    <div className="bg-arena-dark/70 p-2.5 rounded-lg border border-arena-cardBorder/60">
                      <span className="text-[10px] text-arena-muted uppercase block font-semibold">Spendable Budget</span>
                      <span className="text-sm font-black font-mono text-arena-cyan">
                        ${(snapshot?.myAffordability?.spendableBudget ?? myTeamLive.purse).toFixed(2)}M
                      </span>
                    </div>

                    <div className="bg-arena-dark/70 p-2.5 rounded-lg border border-arena-cyan/40 bg-arena-dark">
                      <span className="text-[10px] text-arena-cyan uppercase block font-black">Max Affordable Bid</span>
                      <span className="text-base font-black font-mono text-ink shadow-cyan-glow">
                        ${(snapshot?.myAffordability?.maxAffordableBid ?? myTeamLive.purse).toFixed(2)}M
                      </span>
                    </div>
                  </div>

                  {/* Advisory / Safeguard Warning */}
                  {snapshot?.myAffordability?.warning && (
                    <div className="p-2.5 rounded-lg bg-arena-gold/10 border border-arena-gold/30 text-arena-gold text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 flex-shrink-0 text-arena-gold" />
                      <span>{snapshot.myAffordability.warning}</span>
                    </div>
                  )}

                  {/* Squad positions: what is still needed for a legal starting eleven */}
                  {myNeeds &&
                    (myNeeds.canFieldEleven ? (
                      <div className="p-2.5 rounded-lg bg-arena-green/10 border border-arena-green/30 text-arena-green text-xs flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                        <span>
                          Your squad can field a legal eleven ({myNeeds.formationsReady} of 12 formations).
                        </span>
                      </div>
                    ) : (
                      <div className="p-2.5 rounded-lg bg-arena-rose/10 border border-arena-rose/30 text-arena-rose text-xs flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0" />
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
                  <span className="text-[11px] text-arena-muted uppercase font-bold tracking-wider">
                    Quick Bid Options {hasAcceptedBid ? `(+Min: $${minIncrement}M)` : `(Opening: $${basePrice.toFixed(2)}M)`}
                  </span>
                  {hasAcceptedBid ? (
                    <span className="text-[10px] text-arena-muted font-mono bg-arena-surface px-2 py-0.5 rounded-full border border-arena-cardBorder">
                      Opening Bid Placed (+0M Closed)
                    </span>
                  ) : (
                    <span className="text-[10px] text-arena-cyan font-mono bg-arena-cyan/10 px-2 py-0.5 rounded-full border border-arena-cyan/30 animate-pulse">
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
                      isPaused ||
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
                        className={`py-3 px-4 rounded-xl border transition-all font-bold text-sm flex flex-col items-center justify-center ${
                          hasAcceptedBid
                            ? 'bg-arena-surface/30 border-arena-cardBorder/30 text-arena-muted/50 cursor-not-allowed opacity-40'
                            : 'bg-arena-surface border-arena-cyan/40 hover:border-arena-cyan hover:bg-arena-cyan/10 text-arena-cyan shadow-sm disabled:opacity-40 disabled:hover:border-arena-cardBorder disabled:hover:bg-arena-surface'
                        }`}
                      >
                        <div className="flex items-center gap-1">
                          <span className={hasAcceptedBid ? 'text-arena-muted/60 font-black' : 'text-arena-cyan font-black'}>
                            +0M
                          </span>
                          {hasAcceptedBid && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-arena-cardBorder/40 text-arena-muted uppercase font-mono">
                              Taken
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-arena-muted font-normal mt-0.5">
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
                          isPaused ||
                          isHighestBidder ||
                          !canAfford
                        }
                        title={
                          targetBid > maxAllowedBid
                            ? `Bid of $${targetBid.toFixed(2)}M exceeds your maximum affordable bid ($${maxAllowedBid.toFixed(2)}M).`
                            : `Place bid of $${targetBid.toFixed(2)}M`
                        }
                        className="py-3 px-4 rounded-xl bg-arena-surface border border-arena-cardBorder hover:border-arena-cyan hover:bg-arena-cyan/10 transition-all font-bold text-sm flex flex-col items-center justify-center disabled:opacity-40 disabled:hover:border-arena-cardBorder disabled:hover:bg-arena-surface"
                      >
                        <span className="text-arena-cyan font-black">+${inc}M</span>
                        <span className="text-[10px] text-arena-muted font-normal">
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
                  <span className="absolute left-3 top-3 text-arena-muted font-bold">$</span>
                  <input
                    type="number"
                    step="0.1"
                    placeholder={`Custom bid (min $${minNextBid.toFixed(2)}M${
                      snapshot?.myAffordability ? `, max $${snapshot.myAffordability.maxAffordableBid.toFixed(2)}M` : ''
                    })`}
                    value={customBidAmount}
                    onChange={(e) => setCustomBidAmount(e.target.value)}
                    disabled={!currentUserTeam || isSubmittingBid || isPaused || isHighestBidder}
                    className="w-full pl-8 pr-4 py-3 bg-arena-dark border border-arena-cardBorder rounded-full text-ink font-mono text-sm focus:outline-none focus:border-arena-cyan disabled:opacity-50"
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
                    isPaused ||
                    isHighestBidder ||
                    !customBidAmount ||
                    parseFloat(customBidAmount) < minNextBid
                  }
                  className="px-8 py-3 bg-arena-cyan text-arena-dark font-black rounded-full uppercase tracking-wider hover:opacity-80 transition-all shadow-cyan-glow disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  <Gavel className="w-4 h-4" />
                  <span>Submit Bid</span>
                </button>
              </div>

              {/* Dynamic Status Notification */}
              {isHighestBidder && (
                <div className="p-3 bg-arena-green/10 border border-arena-green/30 rounded-xl text-arena-green text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  Your franchise currently holds the winning bid! Wait for competing bids.
                </div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT PANEL: Live Bids, Scoreboard, Recent Sales (4 Columns) */}
        <aside className="lg:col-span-4 space-y-6">
          {/* Panel Tab Switcher */}
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-1 flex items-center gap-1">
            <button
              onClick={() => setActiveTab('bids')}
              className={`flex-1 py-2 rounded-full text-xs font-bold uppercase transition-all flex items-center justify-center gap-1.5 ${
                activeTab === 'bids'
                  ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                  : 'text-arena-muted hover:text-ink'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Live Bids
            </button>

            <button
              onClick={() => setActiveTab('scoreboard')}
              className={`flex-1 py-2 rounded-full text-xs font-bold uppercase transition-all flex items-center justify-center gap-1.5 ${
                activeTab === 'scoreboard'
                  ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                  : 'text-arena-muted hover:text-ink'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Teams
            </button>

            <button
              onClick={() => setActiveTab('activity')}
              className={`flex-1 py-2 rounded-full text-xs font-bold uppercase transition-all flex items-center justify-center gap-1.5 ${
                activeTab === 'activity'
                  ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                  : 'text-arena-muted hover:text-ink'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Sales
            </button>
          </div>

          {/* TAB 1: Live Bids Stream */}
          {activeTab === 'bids' && (
            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-card-depth space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-arena-muted">
                  Lot Bid Log
                </span>
                <span className="text-[11px] text-arena-cyan font-mono font-bold">
                  {recentBids.length} bids placed
                </span>
              </div>

              <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
                {recentBids.length > 0 ? (
                  recentBids.map((bid, idx) => (
                    <div
                      key={bid.id || idx}
                      className={`p-3 rounded-xl border flex items-center justify-between transition-all ${
                        idx === 0
                          ? 'bg-arena-cyan/10 border-arena-cyan/40'
                          : 'bg-arena-surface/60 border-arena-cardBorder/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-arena-dark flex items-center justify-center font-bold text-xs text-arena-cyan border border-arena-cardBorder">
                          {bid.teamName.substring(0, 2).toUpperCase()}
                        </div>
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
                        <span className="text-sm font-black text-ink">
                          ${bid.amount.toFixed(2)}M
                        </span>
                        <span className="text-[9px] text-arena-muted block font-mono">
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
            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-card-depth space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-arena-muted">
                  Franchise Scoreboard ({teams.length})
                </span>
                <span className="text-[11px] text-arena-muted font-bold">
                  Squad Limit: {settings.squadSize}
                </span>
              </div>

              <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                {teams.map((tm) => {
                  const isExpanded = expandedTeamId === tm.teamId;
                  const pursePct = Math.round((tm.purse / tm.initialPurse) * 100);
                  const totalSpent = tm.totalSpent ?? (tm.purchasedPlayers ? tm.purchasedPlayers.reduce((s, p) => s + p.price, 0) : 0);
                  const purchasedList = tm.purchasedPlayers || [];

                  return (
                    <div
                      key={tm.teamId}
                      className={`rounded-xl border transition-all duration-200 overflow-hidden ${
                        isExpanded
                          ? 'bg-arena-surface border-arena-cyan/50'
                          : 'bg-arena-surface/80 border-arena-cardBorder hover:border-arena-cardBorder/80 hover:bg-arena-surface'
                      }`}
                    >
                      {/* Compact Card Header (Clickable/Tappable Target) */}
                      <button
                        type="button"
                        onClick={() => toggleTeamExpand(tm.teamId)}
                        className="w-full text-left p-3.5 space-y-2.5 focus:outline-none focus-visible:ring-1 focus-visible:ring-arena-cyan"
                        aria-expanded={isExpanded}
                        aria-label={`${tm.teamName} squad details, ${isExpanded ? 'expanded' : 'collapsed'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-arena-dark text-arena-cyan font-bold flex items-center justify-center text-xs border border-arena-cardBorder shrink-0">
                              {tm.teamName.substring(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-ink block truncate">
                                {tm.teamName}
                              </span>
                              <span className="text-[10px] text-arena-muted truncate block">
                                Capt: {tm.captainUsername}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right">
                              <span className="text-xs font-black text-arena-green">
                                ${tm.purse.toFixed(1)}M
                              </span>
                              <span className="text-[10px] text-arena-muted block font-mono">
                                {tm.playersCount}/{tm.maxSlots} players
                              </span>
                            </div>
                            <div
                              className={`p-1 rounded-md bg-arena-dark/50 border border-arena-cardBorder/40 transition-transform duration-200 ${
                                isExpanded ? 'rotate-180 text-arena-cyan' : 'text-arena-muted'
                              }`}
                            >
                              <ChevronDown className="w-3.5 h-3.5" />
                            </div>
                          </div>
                        </div>

                        {/* Purse meter */}
                        <div className="w-full bg-arena-dark rounded-full h-1.5 overflow-hidden">
                          <div
                            className="bg-arena-green h-full rounded-full transition-all"
                            style={{ width: `${Math.min(100, Math.max(0, pursePct))}%` }}
                          />
                        </div>

                        {/* Positional Breakdown Badges */}
                        <div className="grid grid-cols-4 gap-1 text-[10px] pt-0.5">
                          <span className="px-1.5 py-0.5 rounded bg-arena-green/10 border border-arena-green/20 text-arena-green font-mono text-center">
                            GK: {tm.positionCounts.GK}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-arena-cyan/10 border border-arena-cyan/20 text-arena-cyan font-mono text-center">
                            DEF: {tm.positionCounts.DEF}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-arena-purple/10 border border-arena-purple/20 text-arena-purple font-mono text-center">
                            MID: {tm.positionCounts.MID}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-arena-gold/10 border border-arena-gold/20 text-arena-gold font-mono text-center">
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
                        <div className="px-3.5 pb-3.5 pt-2 border-t border-arena-cardBorder/60 space-y-3 bg-arena-dark/30 animate-in fade-in duration-200">
                          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-arena-muted pt-1">
                            <span className="flex items-center gap-1.5">
                              <Shield className="w-3.5 h-3.5 text-arena-cyan" />
                              {tm.teamName} — Purchased Players
                            </span>
                            <span className="text-[10px] text-arena-cyan font-mono">
                              {tm.playersCount} {tm.playersCount === 1 ? 'player' : 'players'}
                            </span>
                          </div>

                          {purchasedList.length > 0 ? (
                            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                              {purchasedList.map((player) => {
                                const posStyle =
                                  player.positionGroup === 'GK'
                                    ? 'bg-arena-green/15 text-arena-green border-arena-green/30'
                                    : player.positionGroup === 'DEF'
                                    ? 'bg-arena-cyan/15 text-arena-cyan border-arena-cyan/30'
                                    : player.positionGroup === 'MID'
                                    ? 'bg-arena-purple/15 text-arena-purple border-arena-purple/30'
                                    : 'bg-arena-gold/15 text-arena-gold border-arena-gold/30';

                                return (
                                  <div
                                    key={player.id}
                                    className="p-2 rounded-lg bg-arena-dark/80 border border-arena-cardBorder/60 flex items-center justify-between text-xs hover:border-arena-cardBorder transition-all"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono border shrink-0 ${posStyle}`}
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
                            <div className="py-5 text-center text-xs text-arena-muted italic bg-arena-dark/40 rounded-lg border border-arena-cardBorder/40">
                              No players purchased yet.
                            </div>
                          )}

                          {/* Summary Statistics Footer */}
                          <div className="border-t border-arena-cardBorder/50 pt-2 flex items-center justify-between text-[10px] bg-arena-dark/60 px-3 py-2 rounded-lg font-mono">
                            <div className="text-arena-muted">
                              Total: <span className="text-ink font-bold">{tm.playersCount}</span>
                            </div>
                            <div className="text-arena-muted">
                              Spent: <span className="text-arena-gold font-bold">${totalSpent.toFixed(1)}M</span>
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
            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-card-depth space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-arena-muted">
                  Auction Ledger
                </span>
                <span className="text-[11px] text-arena-muted font-bold">Recent Results</span>
              </div>

              <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
                {recentSales.length > 0 ? (
                  recentSales.map((sale, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-arena-surface/60 rounded-xl border border-arena-cardBorder flex items-center justify-between"
                    >
                      <div>
                        <span className="text-xs font-bold text-ink block">
                          {sale.playerName}
                        </span>
                        <div className="flex items-center gap-1.5 text-[10px] mt-0.5">
                          <span className="text-arena-cyan font-bold">{sale.playerPosition}</span>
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
                          className={`text-xs font-black ${
                            sale.isSold ? 'text-arena-green' : 'text-arena-muted line-through'
                          }`}
                        >
                          ${sale.price.toFixed(2)}M
                        </span>
                        <span className="text-[9px] text-arena-muted block font-mono">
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
