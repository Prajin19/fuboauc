'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { getClientSocket } from '@/lib/socket-client';
import { ArrowLeft, Check, Alert, Spinner, Clock, Send, Gavel, ArrowRight, Skip } from '@/components/icons';
import {
  TradeOfferDto,
  TradingWindowSnapshot,
  TradePlayerItem,
  TradeTransactionDto,
} from '@/modules/trading/types';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import PhaseBanner from '@/components/common/PhaseBanner';
import type { TradingSkipStatus } from '@/server/socket/trading-votes';

export default function TradingArenaPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params?.code as string)?.toUpperCase();

  const [currentUser, setCurrentUser] = useState<any>(null);
  const [roomData, setRoomData] = useState<any>(null);
  const [userTeam, setUserTeam] = useState<any>(null);
  const [windowSnapshot, setWindowSnapshot] = useState<TradingWindowSnapshot | null>(null);
  const [offers, setOffers] = useState<TradeOfferDto[]>([]);
  // Actions this browser just took (offer id, or 'window'). Their room broadcast arrives here
  // too; the action handler already showed the outcome, so the broadcast notice is skipped.
  const ownActionAt = useRef(new Map<string, number>());
  const markOwnAction = (key: string) => ownActionAt.current.set(key, Date.now());
  const isOwnRecentAction = (key: string) => {
    const at = ownActionAt.current.get(key);
    return at !== undefined && Date.now() - at < 15_000;
  };
  const [transactions, setTransactions] = useState<TradeTransactionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notify = useNotification();
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<'market' | 'offers' | 'history'>('market');

  // Proposal Creation State
  const [selectedTargetTeamId, setSelectedTargetTeamId] = useState<string>('');
  const [targetTeamSquad, setTargetTeamSquad] = useState<any[]>([]);
  const [myTeamSquad, setMyTeamSquad] = useState<any[]>([]);
  const [offeredPlayerIds, setOfferedPlayerIds] = useState<string[]>([]);
  const [requestedPlayerIds, setRequestedPlayerIds] = useState<string[]>([]);
  const [proposalMessage, setProposalMessage] = useState<string>('');

  // Counteroffer State: the offer being countered in the proposal form (null: a new proposal)
  const [counterModalOffer, setCounterModalOffer] = useState<TradeOfferDto | null>(null);

  // Countdown timer state
  const [remainingSecs, setRemainingSecs] = useState<number>(0);

  // Skip Trading vote counts (sent on join, on every vote and when a team comes or goes)
  const [skipVotes, setSkipVotes] = useState<TradingSkipStatus | null>(null);

  // 1. Initial Data Fetch
  useEffect(() => {
    let isMounted = true;

    const fetchAllData = async () => {
      try {
        setLoading(true);
        // Auth
        const authRes = await fetch('/api/auth/me');
        const authData = await authRes.json();
        if (authData.success && authData.user) {
          setCurrentUser(authData.user);
        }

        // Room details
        const roomRes = await fetch(`/api/rooms/${code}`);
        const roomJson = await roomRes.json();
        if (!roomJson.success) throw new Error(roomJson.error || 'Failed to load room');
        setRoomData(roomJson.room);

        // Find user's team
        const userMembership = roomJson.room.currentUserMembership;
        if (userMembership?.teamId) {
          const team = roomJson.room.teams.find((t: any) => t.id === userMembership.teamId);
          setUserTeam(team || null);
          if (team) {
            // Fetch my squad
            const squadRes = await fetch(`/api/rooms/${code}/teams/${team.id}/squad`);
            const squadJson = await squadRes.json();
            if (squadJson.success) {
              setMyTeamSquad(squadJson.squad.allPlayers || []);
            }
          }
        }

        // Trading Window Status
        const winRes = await fetch(`/api/rooms/${code}/trading/window`);
        const winJson = await winRes.json();
        if (winJson.success) {
          setWindowSnapshot(winJson.window);
          setRemainingSecs(winJson.window.remainingSeconds);
        }

        // Offers
        const offersRes = await fetch(`/api/rooms/${code}/trading/offers?filter=all`);
        const offersJson = await offersRes.json();
        if (offersJson.success) {
          setOffers(offersJson.offers || []);
        }

        // History
        const histRes = await fetch(`/api/rooms/${code}/trading/history`);
        const histJson = await histRes.json();
        if (histJson.success) {
          setTransactions(histJson.transactions || []);
        }
      } catch (err: any) {
        if (isMounted) setError(err.message || 'Error loading trading arena');
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchAllData();

    return () => {
      isMounted = false;
    };
  }, [code]);

  // 2. Fetch target squad when opponent team selected
  useEffect(() => {
    if (!selectedTargetTeamId) {
      setTargetTeamSquad([]);
      return;
    }

    fetch(`/api/rooms/${code}/teams/${selectedTargetTeamId}/squad`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setTargetTeamSquad(data.squad.allPlayers || []);
        }
      })
      .catch(() => {});
  }, [code, selectedTargetTeamId]);

  // 3. Socket.IO Listeners
  useEffect(() => {
    if (!roomData?.id) return;

    const socket = getClientSocket();

    const joinChannel = () => {
      socket.emit('trade:join-room', { roomId: roomData.id });
    };

    if (socket.connected) {
      joinChannel();
    } else {
      socket.on('connect', joinChannel);
    }

    // Broadcast offers carry no per-viewer buttons (the server clears canAccept etc.). Show the
    // new state at once, then fetch this viewer's own copy to get the right buttons back.
    // Older copies never overwrite newer ones (events and fetches can arrive out of order).
    const upsertOffer = (offer: TradeOfferDto) => {
      setOffers((prev) => {
        const old = prev.find((o) => o.id === offer.id);
        if (old && old.updatedAt > offer.updatedAt) return prev;
        return [offer, ...prev.filter((o) => o.id !== offer.id)];
      });
    };
    const applyBroadcastOffer = (offer: TradeOfferDto) => {
      upsertOffer(offer);
      fetch(`/api/rooms/${code}/trading/offers/${offer.id}`)
        .then((res) => res.json())
        .then((data) => {
          if (data.success && data.offer) upsertOffer(data.offer);
        })
        .catch(() => {});
    };
    const isMyOffer = (offer: TradeOfferDto) =>
      !!userTeam?.id && (offer.senderTeamId === userTeam.id || offer.receiverTeamId === userTeam.id);

    socket.on('trade:window-updated', (snap: TradingWindowSnapshot) => {
      setWindowSnapshot(snap);
      setRemainingSecs(snap.remainingSeconds);
      // Whether offers can be accepted or countered depends on the window: reload them.
      fetch(`/api/rooms/${code}/trading/offers?filter=all`)
        .then((res) => res.json())
        .then((data) => {
          if (data.success) setOffers(data.offers || []);
        })
        .catch(() => {});
      if (isOwnRecentAction('window')) return;
      notify.info('Market Status', `Transfer Market is now ${snap.status}.`);
    });

    socket.on('trade:skip-votes', (status: TradingSkipStatus) => {
      if (status.roomId !== roomData.id) return;
      setSkipVotes(status);
      if (status.ended) {
        markOwnAction('window'); // this notice replaces the generic "market closed" one
        notify.success('Trading Skipped', 'Every team online skipped the rest of trading. Lock your final eleven now.');
      }
    });

    socket.on('trade:new-offer', (newOffer: TradeOfferDto) => {
      applyBroadcastOffer(newOffer);
      if (userTeam?.id && newOffer.receiverTeamId === userTeam.id) {
        notify.info('New Trade Proposal', `Franchise ${newOffer.senderTeamName} sent you a trade proposal!`);
      }
    });

    socket.on('trade:counteroffer', (counteredOffer: TradeOfferDto) => {
      applyBroadcastOffer(counteredOffer);
      // The team that countered is now the proposing team; tell the other side.
      if (isMyOffer(counteredOffer) && counteredOffer.proposingTeamId !== userTeam?.id) {
        notify.info('Counteroffer Received', `Franchise ${counteredOffer.proposingTeamName} sent a counteroffer.`);
      }
    });

    socket.on('trade:accepted', (acceptedOffer: TradeOfferDto) => {
      applyBroadcastOffer(acceptedOffer);
      if (isOwnRecentAction(acceptedOffer.id)) return;
      if (isMyOffer(acceptedOffer)) {
        notify.success('Trade Accepted', 'Trade proposal was accepted!');
      }
    });

    socket.on('trade:rejected', (rejectedOffer: TradeOfferDto) => {
      applyBroadcastOffer(rejectedOffer);
      if (isOwnRecentAction(rejectedOffer.id)) return;
      if (isMyOffer(rejectedOffer)) {
        notify.warning('Trade Rejected', 'Trade proposal was declined.');
      }
    });

    socket.on('trade:withdrawn', (withdrawnOffer: TradeOfferDto) => {
      applyBroadcastOffer(withdrawnOffer);
      if (isOwnRecentAction(withdrawnOffer.id)) return;
      if (isMyOffer(withdrawnOffer)) {
        notify.info('Proposal Withdrawn', `Franchise ${withdrawnOffer.proposingTeamName} withdrew its proposal.`);
      }
    });

    socket.on('trade:expired', (data: { offer: TradeOfferDto; reason: string }) => {
      applyBroadcastOffer(data.offer);
      if (isOwnRecentAction(data.offer.id)) return;
      if (isMyOffer(data.offer)) {
        notify.warning('Trade Expired', data.reason);
      }
    });

    socket.on('trade:executed', (data: { offer: TradeOfferDto; transaction: TradeTransactionDto }) => {
      applyBroadcastOffer(data.offer);
      setTransactions((prev) => [data.transaction, ...prev.filter((t) => t.id !== data.transaction.id)]);
      if (isOwnRecentAction(data.offer.id)) return;
      notify.success('Trade Executed', `Atomic trade completed between ${data.offer.senderTeamName} and ${data.offer.receiverTeamName}!`);
    });

    socket.on('trade:ownership-updated', () => {
      // Refresh my squad
      if (userTeam?.id) {
        fetch(`/api/rooms/${code}/teams/${userTeam.id}/squad`)
          .then((res) => res.json())
          .then((data) => {
            if (data.success) {
              const players = data.squad.allPlayers || [];
              setMyTeamSquad(players);
              // A player who has just been traded away cannot stay selected.
              const owned = new Set(players.map((p: any) => p.playerId));
              setOfferedPlayerIds((prev) => prev.filter((id) => owned.has(id)));
            }
          });
      }
      if (selectedTargetTeamId) {
        fetch(`/api/rooms/${code}/teams/${selectedTargetTeamId}/squad`)
          .then((res) => res.json())
          .then((data) => {
            if (data.success) {
              const players = data.squad.allPlayers || [];
              setTargetTeamSquad(players);
              const owned = new Set(players.map((p: any) => p.playerId));
              setRequestedPlayerIds((prev) => prev.filter((id) => owned.has(id)));
            }
          });
      }
    });

    return () => {
      socket.off('connect', joinChannel);
      socket.off('trade:window-updated');
      socket.off('trade:skip-votes');
      socket.off('trade:new-offer');
      socket.off('trade:counteroffer');
      socket.off('trade:accepted');
      socket.off('trade:rejected');
      socket.off('trade:withdrawn');
      socket.off('trade:expired');
      socket.off('trade:executed');
      socket.off('trade:ownership-updated');
      socket.emit('trade:leave-room', { roomId: roomData.id });
    };
  }, [roomData?.id, userTeam?.id, selectedTargetTeamId, code]);

  // 4. Timer Interval
  useEffect(() => {
    if (windowSnapshot?.status !== 'OPEN' || remainingSecs <= 0) return;

    const interval = setInterval(() => {
      setRemainingSecs((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [windowSnapshot?.status, remainingSecs]);

  // Submit Trade Proposal
  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (counterModalOffer) return handleSubmitCounter();
    if (!userTeam || !selectedTargetTeamId || offeredPlayerIds.length === 0 || requestedPlayerIds.length === 0) {
      notify.warning('Incomplete Proposal', 'Please select both a franchise and at least one player on each side of the exchange.');
      return;
    }

    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/trading/offers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderTeamId: userTeam.id,
          receiverTeamId: selectedTargetTeamId,
          offeredPlayerIds,
          requestedPlayerIds,
          message: proposalMessage,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      setOffers((prev) => [data.offer, ...prev.filter((o) => o.id !== data.offer.id)]);
      setOfferedPlayerIds([]);
      setRequestedPlayerIds([]);
      setProposalMessage('');
      setActiveTab('offers');
      notify.success('Proposal Submitted', 'Trade offer successfully sent to opponent franchise!');
    } catch (err: any) {
      notify.error('Proposal Failed', err.message || 'Failed to submit proposal');
    } finally {
      setActionLoading(false);
    }
  };

  // Offer Actions: Accept, Reject, Withdraw
  const handleAcceptOffer = async (offerId: string, versionNumber: number) => {
    const ok = await confirm({
      title: 'Accept Trade Proposal?',
      description: 'Are you sure you want to accept this trade proposal? Squad rosters and purse balances will be transferred atomically and irreversibly.',
      confirmText: 'Accept Trade',
      variant: 'primary',
    });
    if (!ok) return;

    setActionLoading(true);
    markOwnAction(offerId);
    try {
      const res = await fetch(`/api/rooms/${code}/trading/offers/${offerId}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionNumber }),
      });
      const data = await res.json();
      if (!data.success) {
        // The trade could no longer go through and was expired: show it as expired right away.
        if (data.expired && data.offer) {
          setOffers((prev) => prev.map((o) => (o.id === offerId ? data.offer : o)));
        }
        throw new Error(data.error);
      }
      setOffers((prev) => prev.map((o) => (o.id === offerId ? data.offer : o)));
      if (data.executed) {
        notify.success('Trade Executed', 'Trade successfully executed! Players have been transferred atomically.');
      } else {
        notify.info('Offer Accepted', 'Trade offer accepted. Awaiting confirmation.');
      }
    } catch (err: any) {
      notify.error('Trade Failed', err.message || 'Failed to accept trade');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRejectOffer = async (offerId: string) => {
    const ok = await confirm({
      title: 'Reject Trade Offer?',
      description: 'Are you sure you want to decline this trade proposal? This action cannot be undone.',
      confirmText: 'Reject Offer',
      variant: 'destructive',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      markOwnAction(offerId);
      const res = await fetch(`/api/rooms/${code}/trading/offers/${offerId}/reject`, { method: 'POST' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setOffers((prev) => prev.map((o) => (o.id === offerId ? data.offer : o)));
      notify.info('Trade Rejected', 'Trade proposal was declined.');
    } catch (err: any) {
      notify.error('Reject Failed', err.message || 'Failed to reject trade');
    } finally {
      setActionLoading(false);
    }
  };

  const handleWithdrawOffer = async (offerId: string) => {
    const ok = await confirm({
      title: 'Withdraw Trade Proposal?',
      description: 'Are you sure you want to withdraw this proposal? Opponent will no longer be able to accept it.',
      confirmText: 'Withdraw Proposal',
      variant: 'warning',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      markOwnAction(offerId);
      const res = await fetch(`/api/rooms/${code}/trading/offers/${offerId}/withdraw`, { method: 'POST' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setOffers((prev) => prev.map((o) => (o.id === offerId ? data.offer : o)));
      notify.info('Proposal Withdrawn', 'Trade proposal has been withdrawn.');
    } catch (err: any) {
      notify.error('Withdraw Failed', err.message || 'Failed to withdraw trade');
    } finally {
      setActionLoading(false);
    }
  };

  // Submit Counteroffer
  const handleSubmitCounter = async () => {
    if (!counterModalOffer) return;
    if (offeredPlayerIds.length === 0 || requestedPlayerIds.length === 0) {
      notify.warning('Incomplete Counteroffer', 'Please select at least one player on each side for the counteroffer.');
      return;
    }

    setActionLoading(true);
    try {
      markOwnAction(counterModalOffer.id);
      const res = await fetch(`/api/rooms/${code}/trading/offers/${counterModalOffer.id}/counter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offeredPlayerIds,
          requestedPlayerIds,
          message: proposalMessage,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setOffers((prev) => prev.map((o) => (o.id === counterModalOffer.id ? data.offer : o)));
      cancelCounter();
      setActiveTab('offers');
      notify.success('Counteroffer Submitted', 'Counteroffer successfully submitted!');
    } catch (err: any) {
      notify.error('Counteroffer Failed', err.message || 'Failed to submit counteroffer');
    } finally {
      setActionLoading(false);
    }
  };

  // Opens the proposal form on the latest terms of `offer`; both sides can be changed.
  const startCounter = (offer: TradeOfferDto) => {
    const isOfferSender = offer.senderTeamId === userTeam?.id;
    const mySide = isOfferSender ? offer.comparison.senderSide : offer.comparison.receiverSide;
    const theirSide = isOfferSender ? offer.comparison.receiverSide : offer.comparison.senderSide;
    setCounterModalOffer(offer);
    setSelectedTargetTeamId(theirSide.teamId);
    setOfferedPlayerIds(mySide.players.map((p) => p.id));
    setRequestedPlayerIds(theirSide.players.map((p) => p.id));
    setProposalMessage('');
    setActiveTab('market');
  };

  const cancelCounter = () => {
    setCounterModalOffer(null);
    setOfferedPlayerIds([]);
    setRequestedPlayerIds([]);
    setProposalMessage('');
  };

  const formatTimer = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const otherTeams = (roomData?.teams || []).filter((t: any) => t.id !== userTeam?.id);

  if (loading) {
    return (
      <div className="min-h-screen bg-arena-dark flex flex-col items-center justify-center space-y-3">
        <Spinner className="w-8 h-8 text-arena-cyan animate-spin" />
        <span className="text-xs text-arena-muted uppercase tracking-wider font-semibold">
          Synchronizing Transfer Market #{code}...
        </span>
      </div>
    );
  }

  const isWindowOpen = windowSnapshot?.status === 'OPEN';
  const skipCounted = Boolean(userTeam?.id && skipVotes?.teamIds.includes(userTeam.id));

  // Skip Trading is a team vote: trading ends once every team online has voted (vote=false withdraws).
  const handleSkipVote = (vote: boolean) => {
    if (roomData?.id) getClientSocket().emit('trade:vote-skip', { roomId: roomData.id, vote });
  };

  return (
    <div className="min-h-screen bg-arena-dark text-ink flex flex-col">
      {/* Top Navigation Strip */}
      <div className="h-16 border-b border-arena-cardBorder/80 bg-arena-card/60 backdrop-blur-md px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-4">
          <Link
            href={`/rooms/${code}`}
            className="flex items-center space-x-2 text-xs sm:text-sm font-semibold text-arena-muted hover:text-ink transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Room Lobby</span>
          </Link>
          <div className="h-4 w-px bg-arena-cardBorder hidden sm:block" />
          <div className="flex items-center space-x-2.5">
            <div>
              <h1 className="text-sm font-bold text-ink flex items-center gap-2">
                <span>Transfer Market</span>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-full bg-arena-cyan/15 text-arena-cyan border border-arena-cyan/30">
                  {code}
                </span>
              </h1>
              <p className="text-[11px] text-arena-muted">
                Atomic player exchanges & strategic multi-player trades
              </p>
            </div>
          </div>
          <Link
            href={`/rooms/${code}/auction`}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-arena-card hover:bg-arena-surface border border-arena-cyan/30 text-xs font-semibold text-arena-cyan hover:text-ink transition-colors"
          >
            <Gavel className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Live Auction Arena</span>
            <span className="sm:hidden">Auction</span>
          </Link>
        </div>

        {/* Status Pill & Timer */}
        <div className="flex items-center space-x-3">
          <div
            className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 border ${
              windowSnapshot?.status === 'OPEN'
                ? 'bg-arena-green/15 text-arena-green border-arena-green/40'
                : windowSnapshot?.status === 'PAUSED'
                ? 'bg-arena-gold/15 text-arena-gold border-arena-gold/40'
                : 'bg-arena-card border-arena-cardBorder text-arena-muted'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                windowSnapshot?.status === 'OPEN'
                  ? 'bg-arena-green animate-pulse'
                  : windowSnapshot?.status === 'PAUSED'
                  ? 'bg-arena-gold'
                  : 'bg-arena-muted'
              }`}
            />
            <span>{windowSnapshot?.status || 'NOT_STARTED'}</span>
          </div>

          <div className="bg-arena-dark px-3 py-1.5 rounded-xl border border-arena-cardBorder flex items-center space-x-2 font-mono text-sm font-bold text-ink shadow-inner">
            <Clock className="w-4 h-4 text-arena-cyan" />
            <span>{formatTimer(remainingSecs)}</span>
          </div>
        </div>
      </div>

      {/* Main Container */}
      <div className="max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6 flex-1 flex flex-col">
        <PhaseBanner code={code} roomId={roomData?.id} pagePhases={['TRADING']} />

        {isWindowOpen && (
          <div className="bg-arena-card border border-arena-cardBorder rounded-xl px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3">
            <span className="text-arena-muted">
              Done trading? When every team online presses Skip Trading, the market closes now instead of when the timer
              runs out, and teams lock their final eleven. Proposing or countering an offer withdraws your team&apos;s vote.
            </span>
            <button
              type="button"
              onClick={() => handleSkipVote(!skipCounted)}
              disabled={!userTeam}
              title={skipCounted ? "Click again to withdraw your team's vote." : undefined}
              className={`px-3 py-1.5 rounded-full font-bold uppercase tracking-wider flex items-center gap-1.5 border transition-all disabled:opacity-50 shrink-0 ${
                skipCounted
                  ? 'bg-arena-cyan/20 border-arena-cyan text-arena-cyan'
                  : 'bg-arena-dark border-arena-cardBorder text-ink hover:border-arena-cyan'
              }`}
            >
              <Skip className="w-3.5 h-3.5" />
              <span>Skip Trading</span>
              {skipCounted && <Check className="w-3.5 h-3.5" />}
              <span className="font-mono">{skipVotes ? `${skipVotes.yes}/${skipVotes.needed}` : '–'}</span>
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex items-center space-x-2 border-b border-arena-cardBorder pb-3">
          <button
            onClick={() => setActiveTab('market')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold flex items-center gap-2 transition-all ${
              activeTab === 'market'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-ink hover:bg-arena-card'
            }`}
          >
            <span>Propose Exchange</span>
          </button>
          <button
            onClick={() => setActiveTab('offers')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold flex items-center gap-2 transition-all relative ${
              activeTab === 'offers'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-ink hover:bg-arena-card'
            }`}
          >
            <span>Negotiations & Proposals</span>
            {offers.filter((o) => o.status === 'PENDING' || o.status === 'COUNTERED').length > 0 && (
              <span className="w-4 h-4 rounded-full bg-arena-gold text-arena-dark text-[10px] font-extrabold flex items-center justify-center">
                {offers.filter((o) => o.status === 'PENDING' || o.status === 'COUNTERED').length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold flex items-center gap-2 transition-all ${
              activeTab === 'history'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-ink hover:bg-arena-card'
            }`}
          >
            <span>Transfer Ledger ({transactions.length})</span>
          </button>
        </div>

        {/* TAB 1: PROPOSE EXCHANGE WORKBENCH */}
        {activeTab === 'market' && (
          <div className="space-y-6">
            {!isWindowOpen && (
              <div className="p-4 rounded-2xl bg-arena-gold/10 border border-arena-gold/30 text-arena-gold text-xs sm:text-sm flex items-center gap-3">
                <Alert className="w-5 h-5 shrink-0 text-arena-gold" />
                <span>
                  {windowSnapshot?.status === 'CLOSED'
                    ? 'Trading is closed. Offers that were still open were cancelled when it closed.'
                    : windowSnapshot?.status === 'PAUSED'
                    ? 'Trading is paused.'
                    : 'Trading opens automatically when the auction ends.'}
                </span>
              </div>
            )}

            {isWindowOpen && !userTeam && (
              <div className="p-6 rounded-2xl bg-arena-card border border-arena-cardBorder text-center text-arena-muted">
                <p className="text-sm font-bold text-ink">No Franchise Detected</p>
                <p className="text-xs mt-1">You must captain or belong to a registered franchise to conduct player trades.</p>
              </div>
            )}

            {isWindowOpen && userTeam && (
              <form onSubmit={handleSubmitProposal} className="space-y-6">
                {counterModalOffer && (
                  <div className="bg-arena-cyan/10 border border-arena-cyan/40 rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                        Counteroffer (Version #{counterModalOffer.currentVersionNumber + 1})
                      </h3>
                      <p className="text-xs text-arena-muted">
                        The latest terms are filled in. Change the players on either side, then submit: your team
                        agrees to the new version, and only the other team can accept it.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={cancelCounter}
                      className="px-3 py-1.5 rounded-full text-xs text-arena-muted hover:text-ink flex items-center gap-1"
                    >
 Cancel
                    </button>
                  </div>
                )}

                {/* Target Franchise Selector */}
                <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 sm:p-6 shadow-xl space-y-3">
                  <label className="text-xs font-bold text-arena-muted uppercase tracking-wider block">
                    1. Select Target Franchise to Trade With
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {otherTeams.map((team: any) => {
                      const isSelected = selectedTargetTeamId === team.id;
                      return (
                        <button
                          key={team.id}
                          type="button"
                          onClick={() => {
                            setSelectedTargetTeamId(team.id);
                            setRequestedPlayerIds([]);
                          }}
                          disabled={Boolean(counterModalOffer) && !isSelected}
                          className={`p-3.5 rounded-xl border flex items-center space-x-3 text-left transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                            isSelected
                              ? 'bg-arena-cyan/15 border-arena-cyan shadow-cyan-glow'
                              : 'bg-arena-dark/50 border-arena-cardBorder hover:border-arena-cyan/40'
                          }`}
                        >
                          <div className="w-10 h-10 rounded-xl bg-arena-card border border-arena-cardBorder flex items-center justify-center font-bold text-xs text-arena-cyan uppercase">
                            {team.name.slice(0, 2)}
                          </div>
                          <div>
                            <span className="text-xs font-bold text-ink block">{team.name}</span>
                            <span className="text-[10px] text-arena-muted">
                              Captain: {team.captain?.username || 'Franchise'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Dual Squad Selection Grid */}
                {selectedTargetTeamId && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Left: My Team's Squad (Players to Offer) */}
                    <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 sm:p-6 shadow-xl space-y-3">
                      <div className="flex items-center justify-between pb-2 border-b border-arena-cardBorder">
                        <div>
                          <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                            <span>My Squad ({userTeam.name})</span>
                            <span className="text-xs text-arena-cyan font-normal">
                              ({offeredPlayerIds.length} Selected)
                            </span>
                          </h3>
                          <p className="text-[11px] text-arena-muted">Select player(s) you wish to offer</p>
                        </div>
                      </div>

                      <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                        {myTeamSquad.map((item: any) => {
                          const isSelected = offeredPlayerIds.includes(item.playerId);
                          return (
                            <div
                              key={item.playerId}
                              onClick={() => {
                                setOfferedPlayerIds((prev) =>
                                  isSelected ? prev.filter((id) => id !== item.playerId) : [...prev, item.playerId]
                                );
                              }}
                              className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                                isSelected
                                  ? 'bg-arena-cyan/15 border-arena-cyan shadow-cyan-glow'
                                  : 'bg-arena-dark/40 border-arena-cardBorder hover:border-arena-cardBorder/80'
                              }`}
                            >
                              <div className="flex items-center space-x-3">
                                <span className="w-8 h-7 rounded-lg bg-arena-dark border border-arena-cardBorder flex items-center justify-center text-xs font-mono font-bold text-arena-cyan">
                                  {item.primaryPosition}
                                </span>
                                <div>
                                  <span className="text-xs font-bold text-ink block">{item.name}</span>
                                  <span className="text-[10px] text-arena-muted">
                                    {item.primaryPosition} • {item.nationality}
                                  </span>
                                </div>
                              </div>
                              <div className="w-5 h-5 rounded border flex items-center justify-center text-arena-cyan border-arena-cardBorder">
                                {isSelected && <Check className="w-3.5 h-3.5" />}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Right: Target Team's Squad (Players to Request) */}
                    <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 sm:p-6 shadow-xl space-y-3">
                      <div className="flex items-center justify-between pb-2 border-b border-arena-cardBorder">
                        <div>
                          <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                            <span>Target Squad</span>
                            <span className="text-xs text-arena-gold font-normal">
                              ({requestedPlayerIds.length} Selected)
                            </span>
                          </h3>
                          <p className="text-[11px] text-arena-muted">Select player(s) you wish to receive</p>
                        </div>
                      </div>

                      <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                        {targetTeamSquad.map((item: any) => {
                          const isSelected = requestedPlayerIds.includes(item.playerId);
                          return (
                            <div
                              key={item.playerId}
                              onClick={() => {
                                setRequestedPlayerIds((prev) =>
                                  isSelected ? prev.filter((id) => id !== item.playerId) : [...prev, item.playerId]
                                );
                              }}
                              className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                                isSelected
                                  ? 'bg-arena-gold/15 border-arena-gold shadow-gold-glow'
                                  : 'bg-arena-dark/40 border-arena-cardBorder hover:border-arena-cardBorder/80'
                              }`}
                            >
                              <div className="flex items-center space-x-3">
                                <span className="w-8 h-7 rounded-lg bg-arena-dark border border-arena-cardBorder flex items-center justify-center text-xs font-mono font-bold text-arena-cyan">
                                  {item.primaryPosition}
                                </span>
                                <div>
                                  <span className="text-xs font-bold text-ink block">{item.name}</span>
                                  <span className="text-[10px] text-arena-muted">
                                    {item.primaryPosition} • {item.nationality}
                                  </span>
                                </div>
                              </div>
                              <div className="w-5 h-5 rounded border flex items-center justify-center text-arena-gold border-arena-cardBorder">
                                {isSelected && <Check className="w-3.5 h-3.5" />}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Proposal Submission Bar */}
                {selectedTargetTeamId && (
                  <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-xl space-y-4">
                    <div>
                      <label className="text-xs font-bold text-arena-muted uppercase tracking-wider block mb-1">
                        Negotiation Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={proposalMessage}
                        onChange={(e) => setProposalMessage(e.target.value)}
                        placeholder="e.g. Offering elite defender depth in exchange for attacking wing flair..."
                        className="w-full bg-arena-dark border border-arena-cardBorder rounded-full px-4 py-2 text-xs sm:text-sm text-ink placeholder-arena-muted focus:outline-none focus:border-arena-cyan"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <span className="text-xs text-arena-muted">
                        Exchange: <strong>{offeredPlayerIds.length}</strong> player(s) for{' '}
                        <strong>{requestedPlayerIds.length}</strong> player(s)
                      </span>

                      <button
                        type="submit"
                        disabled={
                          !isWindowOpen ||
                          actionLoading ||
                          offeredPlayerIds.length === 0 ||
                          requestedPlayerIds.length === 0
                        }
                        className="px-6 py-2.5 rounded-full bg-arena-cyan hover:bg-arena-cyan/90 text-arena-dark font-extrabold text-xs sm:text-sm uppercase tracking-wider shadow-cyan-glow flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                      >
                        {actionLoading ? <Spinner className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        <span>
                          {counterModalOffer
                            ? `Submit Counteroffer (Version #${counterModalOffer.currentVersionNumber + 1})`
                            : 'Submit Formal Proposal'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}
          </div>
        )}

        {/* TAB 2: ACTIVE NEGOTIATIONS & PROPOSALS */}
        {activeTab === 'offers' && (
          <div className="space-y-4">
            {offers.length === 0 && (
              <div className="p-12 text-center text-arena-muted bg-arena-card border border-arena-cardBorder rounded-2xl space-y-2">
                <h3 className="text-sm font-bold text-ink">No Active Trade Negotiations</h3>
                <p className="text-xs text-arena-muted">
                  Use the &quot;Propose Exchange&quot; tab to initiate player exchange talks with other managers.
                </p>
              </div>
            )}

            {offers.map((offer) => {
              const isSender = offer.senderTeamId === userTeam?.id;
              const isReceiver = offer.receiverTeamId === userTeam?.id;

              return (
                <div
                  key={offer.id}
                  className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-xl space-y-4"
                >
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-arena-cardBorder">
                    <div className="flex items-center space-x-3">
                      <span className="text-xs font-extrabold text-ink">
                        {offer.senderTeamName} <ArrowRight className="w-3 h-3 inline -mt-0.5" /> {offer.receiverTeamName}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-arena-dark border border-arena-cardBorder text-arena-cyan">
                        Version #{offer.currentVersionNumber}
                      </span>
                    </div>

                    <div className="flex items-center space-x-2">
                      <span
                        className={`text-[10px] font-bold uppercase px-2.5 py-1 rounded-full border ${
                          offer.status === 'EXECUTED'
                            ? 'bg-arena-green/20 text-arena-green border-arena-green/40'
                            : offer.status === 'REJECTED' || offer.status === 'WITHDRAWN' || offer.status === 'EXPIRED'
                            ? 'bg-arena-rose/10 text-arena-rose border-arena-rose/40'
                            : offer.status === 'COUNTERED'
                            ? 'bg-arena-gold/20 text-arena-gold border-arena-gold/40'
                            : 'bg-arena-cyan/20 text-arena-cyan border-arena-cyan/40'
                        }`}
                      >
                        {offer.status}
                      </span>
                    </div>
                  </div>

                  {/* Side by side exchange view */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Sender side */}
                    <div className="p-3 rounded-xl bg-arena-dark/40 border border-arena-cardBorder/60 space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-arena-cyan">
                        <span>{offer.senderTeamName} Transfers:</span>
                        <span>{offer.comparison.senderSide.players.length} Player(s)</span>
                      </div>
                      <div className="space-y-1">
                        {offer.comparison.senderSide.players.map((p) => (
                          <div
                            key={p.id}
                            className="text-xs p-2 rounded-lg bg-arena-card border border-arena-cardBorder flex items-center justify-between"
                          >
                            <span className="font-semibold text-ink">{p.name}</span>
                            <span className="text-[10px] font-mono text-arena-gold">{p.primaryPosition} • {p.nationality || 'Pro'}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Receiver side */}
                    <div className="p-3 rounded-xl bg-arena-dark/40 border border-arena-cardBorder/60 space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-arena-gold">
                        <span>{offer.receiverTeamName} Transfers:</span>
                        <span>{offer.comparison.receiverSide.players.length} Player(s)</span>
                      </div>
                      <div className="space-y-1">
                        {offer.comparison.receiverSide.players.map((p) => (
                          <div
                            key={p.id}
                            className="text-xs p-2 rounded-lg bg-arena-card border border-arena-cardBorder flex items-center justify-between"
                          >
                            <span className="font-semibold text-ink">{p.name}</span>
                            <span className="text-[10px] font-mono text-arena-gold">{p.primaryPosition} • {p.nationality || 'Pro'}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Message & Proposer info */}
                  <div className="flex items-center justify-between text-xs text-arena-muted pt-2 border-t border-arena-cardBorder/60">
                    <div>
                      {offer.message && <p className="italic text-ink/80">&quot;{offer.message}&quot;</p>}
                      <span className="text-[10px] block mt-0.5">
                        Latest terms proposed by <strong>{offer.proposingTeamName}</strong>
                      </span>
                    </div>

                    {/* Action buttons */}
                    <div className="flex items-center space-x-2">
                      {offer.canAccept && (
                        <button
                          onClick={() => handleAcceptOffer(offer.id, offer.currentVersionNumber)}
                          disabled={actionLoading}
                          className="px-3.5 py-1.5 rounded-full bg-arena-green text-arena-dark font-black text-xs uppercase shadow-green-glow hover:opacity-80 transition-all disabled:opacity-50"
                        >
                          Accept Exchange
                        </button>
                      )}

                      {offer.canCounter && (
                        <button
                          onClick={() => startCounter(offer)}
                          disabled={actionLoading}
                          className="px-3 py-1.5 rounded-full bg-arena-cyan/20 border border-arena-cyan text-arena-cyan font-bold text-xs hover:bg-arena-cyan hover:text-arena-dark transition-all disabled:opacity-50"
                        >
                          Counteroffer
                        </button>
                      )}

                      {offer.canReject && (
                        <button
                          onClick={() => handleRejectOffer(offer.id)}
                          disabled={actionLoading}
                          className="px-3 py-1.5 rounded-full border border-arena-rose/40 text-arena-rose font-bold text-xs hover:bg-arena-rose/10 transition-all disabled:opacity-50"
                        >
                          Reject
                        </button>
                      )}

                      {offer.canWithdraw && (
                        <button
                          onClick={() => handleWithdrawOffer(offer.id)}
                          disabled={actionLoading}
                          className="px-3 py-1.5 rounded-full border border-arena-cardBorder text-arena-muted font-bold text-xs hover:text-ink transition-all disabled:opacity-50"
                        >
                          Withdraw
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* TAB 3: COMPLETED TRANSFERS LEDGER */}
        {activeTab === 'history' && (
          <div className="space-y-4">
            {transactions.length === 0 && (
              <div className="p-12 text-center text-arena-muted bg-arena-card border border-arena-cardBorder rounded-2xl">
                <h3 className="text-sm font-bold text-ink">No Completed Transfers Yet</h3>
                <p className="text-xs text-arena-muted">
                  Executed player exchanges will be permanently recorded here with an immutable audit trail.
                </p>
              </div>
            )}

            {transactions.map((tx) => (
              <div
                key={tx.id}
                className="p-5 rounded-2xl bg-arena-card border border-arena-cardBorder space-y-3 shadow-xl"
              >
                <div className="flex items-center justify-between pb-2 border-b border-arena-cardBorder text-xs">
                  <div className="flex items-center space-x-2">
                    <Check className="w-4 h-4 text-arena-green" />
                    <span className="font-bold text-ink">
                      {tx.team1Name} ⇄ {tx.team2Name}
                    </span>
                    <span className="text-[10px] text-arena-muted font-mono">
                      (Agreed on Version #{tx.versionNumber})
                    </span>
                  </div>
                  <span className="text-[11px] text-arena-muted font-mono">
                    {new Date(tx.executedAt).toLocaleString()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {tx.transfers.map((tr) => (
                    <div
                      key={tr.playerId}
                      className="p-2.5 rounded-xl bg-arena-dark/50 border border-arena-cardBorder/60 flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-bold text-ink block">{tr.playerName}</span>
                        <span className="text-[10px] text-arena-muted">
                          {tr.primaryPosition}
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-arena-cyan">
                        {tr.fromTeamName} <ArrowRight className="w-3 h-3 inline -mt-0.5" /> {tr.toTeamName}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
