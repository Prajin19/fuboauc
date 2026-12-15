'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Check, Alert, Spinner, Lock, Plus, Copy, Trash, Retry, Close } from '@/components/icons';
import { ScrollStrip } from '@/components/common/ScrollStrip';
import { Masthead } from '@/components/ui/Masthead';
import { StatStrip } from '@/components/ui/StatStrip';
import { Tabs } from '@/components/ui/Tabs';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { SectionTitle } from '@/components/ui/SectionTitle';
import RoomChatDrawer from '@/components/chat/RoomChatDrawer';
import { getClientSocket } from '@/lib/socket-client';
import ConnectionStatusBanner, { ConnectionStatus } from '@/components/common/ConnectionStatusBanner';
import PhaseBanner, { noteRoomClosedHere } from '@/components/common/PhaseBanner';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';

export default function RoomLobbyPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params?.code as string)?.toUpperCase();

  const [roomData, setRoomData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'teams' | 'participants' | 'rules' | 'admin'>('teams');

  // Action states
  const [copied, setCopied] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const notify = useNotification();
  const confirm = useConfirm();

  // Create Team modal state
  const [showCreateTeamModal, setShowCreateTeamModal] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');
  const [teamModalError, setTeamModalError] = useState<string | null>(null);

  // Transfer Captaincy modal state
  const [transferTargetId, setTransferTargetId] = useState('');

  // Room Chat Drawer state
  const [showChatDrawer, setShowChatDrawer] = useState(false);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);

  // Network connection indicator state
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connected');
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);

  // Navigation guard to prevent duplicate redirect to auction
  const hasNavigatedRef = useRef<boolean>(false);

  // The lobby's Ready vote: the server's count, kept live over the socket.
  const [readyVotes, setReadyVotes] = useState<{ yes: number; needed: number; teamIds: string[] } | null>(null);

  const fetchUnreadChatCount = () => {
    if (!code) return;
    fetch(`/api/rooms/${code}/chat/read`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && typeof data.unreadCount === 'number') {
          setChatUnreadCount(data.unreadCount);
        }
      })
      .catch(() => {});
  };

  const fetchRoomDetails = async () => {
    if (!code) return;
    try {
      const res = await fetch(`/api/rooms/${code}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Room not found');
      }
      setRoomData(data.room);
    } catch (err: any) {
      setError(err.message || 'Error fetching room data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRoomDetails();
    fetchUnreadChatCount();
  }, [code]);

  // Real-time Lobby synchronization via Socket.IO & Network Reconnection Handling
  useEffect(() => {
    if (!roomData?.id || !code) return;

    // If the room status is already AUCTION_ACTIVE, navigate automatically
    if (roomData.status === 'AUCTION_ACTIVE' && !hasNavigatedRef.current) {
      hasNavigatedRef.current = true;
      router.push(`/rooms/${code}/auction`);
      return;
    }

    const socket = getClientSocket();

    const joinLobbyChannel = () => {
      socket.emit('join_room', roomData.id);
    };

    const handleConnect = async () => {
      setConnectionStatus('restoring');
      joinLobbyChannel();
      try {
        await fetchRoomDetails();
        fetchUnreadChatCount();
      } catch (err) {
        console.error('Error refreshing room lobby after reconnect:', err);
      } finally {
        setConnectionStatus('connected');
        setReconnectAttempt(0);
      }
    };

    const handleDisconnect = () => {
      setConnectionStatus('reconnecting');
    };

    const handleConnectError = () => {
      setConnectionStatus('reconnecting');
    };

    const handleReconnectAttempt = (attempt: number) => {
      setConnectionStatus('reconnecting');
      setReconnectAttempt(attempt);
    };

    const handleReconnect = () => {
      handleConnect();
    };

    const handleReconnectFailed = () => {
      setConnectionStatus('disconnected');
    };

    if (socket.connected) {
      joinLobbyChannel();
    }

    const handleAuctionStarted = (data: { roomId?: string; roomCode?: string }) => {
      if (data.roomId && data.roomId !== roomData.id) return;
      if (data.roomCode && data.roomCode !== code) return;
      if (!hasNavigatedRef.current) {
        hasNavigatedRef.current = true;
        router.push(`/rooms/${code}/auction`);
      }
    };

    const handleStatusUpdated = (data: { roomId?: string; roomCode?: string; status: string }) => {
      if (data.roomId && data.roomId !== roomData.id) return;
      if (data.roomCode && data.roomCode !== code) return;
      setRoomData((prev: any) => prev ? { ...prev, status: data.status } : prev);
      if (data.status === 'AUCTION_ACTIVE' && !hasNavigatedRef.current) {
        hasNavigatedRef.current = true;
        router.push(`/rooms/${code}/auction`);
      }
    };

    const handleAuctionState = (snapshot: any) => {
      if (snapshot.roomId && snapshot.roomId !== roomData.id) return;
      if (snapshot.roomCode && snapshot.roomCode !== code) return;
      if (snapshot.auctionStatus === 'LOT_ACTIVE' || snapshot.roomStatus === 'AUCTION_ACTIVE') {
        if (!hasNavigatedRef.current) {
          hasNavigatedRef.current = true;
          router.push(`/rooms/${code}/auction`);
        }
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.io?.on('reconnect_attempt', handleReconnectAttempt);
    socket.io?.on('reconnect', handleReconnect);
    socket.io?.on('reconnect_failed', handleReconnectFailed);

    const handleVotes = (data: { roomId: string; ready: { yes: number; needed: number; teamIds: string[] } }) => {
      if (data.roomId === roomData.id) setReadyVotes(data.ready);
    };

    // A refused Ready vote, or an auction that could not start.
    const handleAuctionError = (data: { message?: string }) => {
      if (data?.message) notify.error('Auction', data.message);
    };

    socket.on('auction:started', handleAuctionStarted);
    socket.on('room:status-updated', handleStatusUpdated);
    socket.on('auction:state', handleAuctionState);
    socket.on('auction:votes', handleVotes);
    socket.on('auction:error', handleAuctionError);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.io?.off('reconnect_attempt', handleReconnectAttempt);
      socket.io?.off('reconnect', handleReconnect);
      socket.io?.off('reconnect_failed', handleReconnectFailed);

      socket.off('auction:started', handleAuctionStarted);
      socket.off('room:status-updated', handleStatusUpdated);
      socket.off('auction:state', handleAuctionState);
      socket.off('auction:votes', handleVotes);
      socket.off('auction:error', handleAuctionError);
      socket.emit('leave_room', roomData.id);
    };
  }, [roomData?.id, roomData?.status, code, router]);

  // A franchise was formed or left on another page (the Ready count has a new total): reload.
  useEffect(() => {
    if (readyVotes && roomData && readyVotes.needed !== roomData.teams?.length) fetchRoomDetails();
  }, [readyVotes?.needed]);

  const handleCopyCode = () => {
    if (!roomData?.code) return;
    navigator.clipboard.writeText(roomData.code);
    setCopied(true);
    notify.info('Copied Code', `Invitation code ${roomData.code} copied to clipboard!`);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleJoinRoom = async () => {
    setActionLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/rooms/${code}/join`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to join arena');
      await fetchRoomDetails();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamName.trim()) return;
    setActionLoading(true);
    setTeamModalError(null);

    try {
      const res = await fetch(`/api/rooms/${code}/teams`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newTeamName.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to create team');

      setShowCreateTeamModal(false);
      const createdName = newTeamName.trim();
      setNewTeamName('');
      notify.success('Franchise Created', `Team "${createdName}" successfully registered in the arena!`);
      await fetchRoomDetails();
    } catch (err: any) {
      setTeamModalError(err.message);
      notify.error('Registration Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleJoinTeam = async (teamId: string) => {
    setActionLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/rooms/${code}/teams/${teamId}/join`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to join team');
      await fetchRoomDetails();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleLeaveTeam = async (teamId: string) => {
    const ok = await confirm({
      title: 'Leave Franchise?',
      description: 'Are you sure you want to leave your franchise? You will become an unattached Free Agent in this room.',
      confirmText: 'Leave Franchise',
      variant: 'destructive',
    });
    if (!ok) return;

    setActionLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/rooms/${code}/teams/${teamId}/leave`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to leave team');
      notify.info('Left Franchise', 'You are now an unassigned Free Agent.');
      await fetchRoomDetails();
    } catch (err: any) {
      setError(err.message);
      notify.error('Leave Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleTransferCaptaincy = async (teamId: string) => {
    if (!transferTargetId) return;
    const ok = await confirm({
      title: 'Transfer Captaincy?',
      description: 'Are you sure you want to transfer franchise captaincy? You will no longer manage this team.',
      confirmText: 'Transfer Leadership',
      variant: 'warning',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/teams/${teamId}/captain`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId: transferTargetId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to transfer captaincy');
      notify.success('Captaincy Transferred', 'Franchise leadership successfully transferred.');
      setTransferTargetId('');
      await fetchRoomDetails();
    } catch (err: any) {
      notify.error('Transfer Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdateStatus = async (newStatus: string) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update status');
      notify.success('Lifecycle Updated', `Room status transitioned to ${newStatus}.`);
      await fetchRoomDetails();
    } catch (err: any) {
      notify.error('Status Update Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleRegenerateCode = async () => {
    const ok = await confirm({
      title: 'Regenerate Room Code?',
      description: 'Regenerating will invalidate the previous invitation link. Pending participants must use the new room code to join.',
      confirmText: 'Regenerate Code',
      variant: 'warning',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/regenerate-code`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to regenerate code');
      notify.success('Code Regenerated', `New room invitation code: ${data.code}`);
      router.push(`/rooms/${data.code}`);
    } catch (err: any) {
      notify.error('Regenerate Failed', err.message);
      setActionLoading(false);
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    const ok = await confirm({
      title: 'Remove Participant?',
      description: 'Remove this participant from the room and release their franchise membership?',
      confirmText: 'Remove Participant',
      variant: 'destructive',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/members/${targetUserId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to remove participant');
      notify.success('Participant Removed', 'User has been removed from the arena.');
      await fetchRoomDetails();
    } catch (err: any) {
      notify.error('Removal Failed', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCloseRoom = async () => {
    const ok = await confirm({
      title: 'Close and Delete This Room?',
      description:
        'The room and everything in it are deleted for good: teams, squads, auction history, trades, lineups, tournament results and chat. Everyone still in the room is sent back to their dashboard. This cannot be undone.',
      confirmText: 'Close Room',
      variant: 'destructive',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      noteRoomClosedHere(roomData.id);
      const res = await fetch(`/api/rooms/${code}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to close the room');
      notify.success('Room Closed', 'The room and all of its data were deleted.');
      router.push('/dashboard');
    } catch (err: any) {
      notify.error('Close Room Failed', err.message);
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[75vh] flex flex-col items-center justify-center gap-3">
        <Spinner className="w-8 h-8 text-arena-green animate-spin" />
        <span className="kicker">Synchronizing Room Lobby #{code}...</span>
      </div>
    );
  }

  if (error || !roomData) {
    return (
      <div className="max-w-md mx-auto my-16 border-t-4 border-arena-rose bg-arena-surface p-8">
        <Alert className="w-10 h-10 text-arena-rose mb-3" />
        <h2 className="font-display text-3xl leading-none tracking-wide">Arena Unavailable</h2>
        <p className="text-sm text-arena-muted mt-2 mb-6">{error || 'Could not locate this room'}</p>
        <Link
          href="/rooms/browse"
          className="inline-flex px-5 py-2.5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
        >
          Return to Directory
        </Link>
      </div>
    );
  }

  const {
    id,
    name,
    description,
    adminUsername,
    visibility,
    status,
    maxTeams,
    settings,
    members,
    teams,
    isCurrentUserAdmin,
    currentUserMembership,
  } = roomData;

  const isUserMember = Boolean(currentUserMembership);
  const userTeamId = currentUserMembership?.teamId;
  const userTeam = teams.find((t: any) => t.id === userTeamId);
  const canFormTeam = isUserMember && !userTeamId && (status === 'WAITING' || status === 'REGISTRATION_CLOSED') && teams.length < maxTeams;

  // Before the auction every franchise votes Ready; when all of them are, it starts.
  const inLobby = status === 'WAITING' || status === 'REGISTRATION_CLOSED' || status === 'AUCTION_READY';
  const myTeamReady = Boolean(userTeamId && readyVotes?.teamIds.includes(userTeamId));
  const notReadyNames = readyVotes
    ? teams.filter((t: any) => !readyVotes.teamIds.includes(t.id)).map((t: any) => t.name)
    : [];
  const handleReadyVote = () => {
    getClientSocket().emit('auction:vote', { roomId: id, kind: 'ready', vote: !myTeamReady });
  };

  const roomLink =
    'flex items-center gap-1.5 h-11 px-4 font-cond text-[13px] font-semibold uppercase tracking-[0.12em] text-white/65 hover:text-white hover:bg-white/5 transition-colors whitespace-nowrap';
  const btn = 'font-cond font-bold text-sm uppercase tracking-[0.12em] rounded-full press';

  return (
    <div>
      <ConnectionStatusBanner
        status={connectionStatus}
        reconnectAttempt={reconnectAttempt}
        onReconnect={() => getClientSocket().connect()}
      />
      <PhaseBanner code={code} roomId={roomData?.id} pagePhases={['LOBBY']} />

      {/* Lobby masthead: code, visibility and status; the room; your franchise; the numbers */}
      <Masthead
        kicker={
          <span className="flex items-center gap-3 flex-wrap">
            <span className="flex items-center gap-1.5 text-white">
              #{code}
              <button onClick={handleCopyCode} title="Copy Code" aria-label="Copy room code" className="text-white/50 hover:text-white">
                {copied ? <Check className="w-3.5 h-3.5 text-signal" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </span>
            <span className="flex items-center gap-1">
              {visibility === 'PUBLIC' ? null : <Lock className="w-3 h-3 text-arena-rose" />}
              <span>{visibility}</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full ${
                status === 'WAITING'
                  ? 'bg-arena-green text-white'
                  : status === 'REGISTRATION_CLOSED'
                  ? 'bg-arena-rose text-white'
                  : status === 'AUCTION_READY'
                  ? 'bg-white text-ink animate-pulse'
                  : 'border border-white/30 text-white'
              }`}
            >
              {status.replace('_', ' ')}
            </span>
          </span>
        }
        title={name}
        subtitle={description || 'IPL-style football auction room & squad building arena.'}
        aside={
          <div className="flex flex-col items-stretch lg:items-end gap-3">
            {!isUserMember ? (
              <button
                onClick={handleJoinRoom}
                disabled={actionLoading || status !== 'WAITING'}
                className={`${btn} h-12 px-7 bg-arena-green text-white hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-2 disabled:opacity-50`}
              >
                {actionLoading && <Spinner className="w-4 h-4 animate-spin" />}
                <span>{status === 'WAITING' ? 'Join Arena Room' : 'Registration Closed'}</span>
              </button>
            ) : userTeam ? (
              /* My franchise: crest, name and purse */
              <div className="flex items-stretch border border-white/15 bg-white/[0.04]">
                <div className="flex items-center gap-3 px-4 py-3 min-w-0">
                  <TeamCrest name={userTeam.name} size={36} />
                  <div className="min-w-0">
                    <span className="kicker block">My Franchise</span>
                    <span className="font-display text-2xl leading-none tracking-wide block truncate max-w-[220px]">{userTeam.name}</span>
                  </div>
                </div>
                <div className="border-l border-white/15 px-4 py-3">
                  <span className="kicker block">Purse</span>
                  <span className="font-display text-2xl leading-none text-signal">${userTeam.purse.toFixed(1)}M</span>
                </div>
              </div>
            ) : canFormTeam ? (
              <button
                onClick={() => setShowCreateTeamModal(true)}
                className={`${btn} h-12 px-7 bg-arena-green text-white hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-2`}
              >
                <Plus className="w-4 h-4" />
                <span>Found A Franchise</span>
              </button>
            ) : null}

            {(status === 'AUCTION_READY' || status === 'AUCTION_ACTIVE' || status === 'TRADING') && (
              <Link
                href={`/rooms/${code}/auction`}
                className={`${btn} h-11 px-6 bg-white text-ink flex items-center justify-center gap-2 hover:bg-white/90 transition-colors`}
              >
                <span className="relative flex w-2 h-2">
                  <span className="absolute inset-0 rounded-full bg-arena-green animate-ping opacity-70" />
                  <span className="relative w-2 h-2 rounded-full bg-arena-green" />
                </span>
                <span>Enter Live Auction Arena</span>
              </Link>
            )}
          </div>
        }
      >
        {/* Room Metrics Strip */}
        <StatStrip
          dark
          className="mt-7 max-w-3xl"
          stats={[
            { label: 'Franchises', value: `${teams.length} / ${maxTeams}` },
            { label: 'Participants', value: `${members.length} Managers` },
            { label: 'Starting purse', value: `$${settings?.initialPurse ?? 100}M`, accent: true },
            { label: 'Round composition', value: `${settings?.playersPerRound ?? 7} Players/Lot` },
          ]}
        />
      </Masthead>

      {/* Room sections: squad, line-up, market, tournament, chat */}
      {isUserMember && (
        <nav className="bg-ink border-t border-white/10" aria-label="Room">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <ScrollStrip label="Room pages" innerClassName="gap-0">
              {userTeam && (
                <>
                  <Link href={`/rooms/${code}/squad`} className={roomLink}>
                    <span>Squad HQ</span>
                  </Link>
                  <Link href={`/rooms/${code}/lineup`} className={roomLink}>
                    <span>Final XI Pitch</span>
                  </Link>
                </>
              )}
              <Link href={`/rooms/${code}/trading`} className={roomLink}>
                <span>Transfer Market</span>
              </Link>
              <Link href={`/rooms/${code}/tournament`} className={roomLink}>
                <span>Tournament Arena</span>
              </Link>
              <button onClick={() => setShowChatDrawer(true)} className={roomLink}>
                <span>Room Chat</span>
                {chatUnreadCount > 0 && (
                  <span className="min-w-[16px] h-4 px-1 rounded-full bg-arena-green text-white text-[10px] font-bold flex items-center justify-center">
                    {chatUnreadCount}
                  </span>
                )}
              </button>
              <Link
                href={`/rooms/${code}/chat`}
                className={`${roomLink} hidden sm:flex`}
                title="Full Screen Chat"
                aria-label="Full Screen Chat"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </ScrollStrip>
          </div>
        </nav>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Ready To Start: the auction begins as soon as every franchise is ready */}
      {isUserMember && inLobby && (
        <div className="grid sm:grid-cols-[auto_1fr_auto] items-center gap-x-6 gap-y-4 bg-mint border-l-4 border-arena-green px-5 py-4">
          <div className="flex items-baseline gap-1" aria-hidden="true">
            <span className="font-display text-5xl leading-none text-arena-green">
              {readyVotes && teams.length >= 2 ? readyVotes.yes : '–'}
            </span>
            <span className="font-display text-2xl leading-none text-arena-muted">
              /{readyVotes && teams.length >= 2 ? readyVotes.needed : teams.length}
            </span>
          </div>
          <div className="space-y-1 min-w-0">
            <h2 className="font-cond text-base font-bold uppercase tracking-[0.12em]">
              <span>Ready To Start?</span>
            </h2>
            <p className="text-xs text-arena-muted max-w-xl">
              {teams.length < 2
                ? 'At least two franchises are needed before the auction can start.'
                : status === 'AUCTION_READY'
                ? 'The countdown is running: the auction starts when it ends, or as soon as every franchise is ready.'
                : 'The auction starts as soon as every franchise is ready.'}
            </p>
            {teams.length >= 2 && notReadyNames.length > 0 && (
              <p className="text-[11px] text-arena-muted">
                Waiting for: <span className="text-ink">{notReadyNames.join(', ')}</span>
              </p>
            )}
          </div>
          {teams.length >= 2 && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="sr-only">
                Ready {readyVotes ? `${readyVotes.yes}/${readyVotes.needed}` : '–'}
              </span>
              {userTeamId ? (
                <button
                  type="button"
                  onClick={handleReadyVote}
                  title={myTeamReady ? "Click again to withdraw your franchise's ready vote." : undefined}
                  className={`${btn} h-11 px-6 border-2 transition-colors ${
                    myTeamReady
                      ? 'bg-transparent border-arena-green text-arena-green'
                      : 'bg-arena-green border-arena-green text-white hover:bg-arena-green-hover'
                  }`}
                >
                  {myTeamReady ? <><Check className="w-4 h-4 inline -mt-0.5" /> Ready</> : "I'm Ready"}
                </button>
              ) : (
                <span className="text-[11px] text-arena-muted italic">Only franchise members vote</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tabs Navigation */}
      <Tabs
        label="Room sections"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'teams', label: 'Franchises', count: teams.length },
          { id: 'participants', label: 'Participants', count: members.length },
          { id: 'rules', label: 'Rules & Configuration' },
          ...(isCurrentUserAdmin ? [{ id: 'admin' as const, label: 'Admin Headquarters' }] : []),
        ]}
      />

      {/* TAB 1: Teams & Franchises */}
      {activeTab === 'teams' && (
        <div>
          <SectionTitle
            title="Registered Franchises"
            meta={`${teams.length} of ${maxTeams} formed`}
            action={
              canFormTeam && (
                <button
                  onClick={() => setShowCreateTeamModal(true)}
                  className="h-9 px-4 rounded-full bg-arena-green text-white font-cond font-bold text-xs uppercase tracking-[0.12em] flex items-center gap-1.5 hover:bg-arena-green-hover transition-colors press"
                >
                  <Plus className="w-4 h-4" />
                  <span>Found Team</span>
                </button>
              )
            }
          />

          {teams.length === 0 ? (
            <div className="dot-grid px-6 py-12 text-center">
              <h3 className="font-display text-3xl leading-none tracking-wide">No Franchises Founded Yet</h3>
              <p className="text-sm text-arena-muted mt-2 mb-5">
                Be the first manager to create a franchise in this arena!
              </p>
              {canFormTeam && (
                <button
                  onClick={() => setShowCreateTeamModal(true)}
                  className={`${btn} h-10 px-5 bg-arena-green text-white`}
                >
                  Create Team
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {teams.map((team: any) => {
                const isMemberOfThisTeam = team.members.some((m: any) => m.userId === roomData.adminId ? isCurrentUserAdmin : m.username === currentUserMembership?.teamId); // Check ownership
                const isUserCaptain = team.captainId === (currentUserMembership ? members.find((m: any) => m.teamId === team.id && m.role === 'CAPTAIN')?.userId : null);
                const hasSlot = team.members.length < (settings?.maxMembersPerTeam ?? 1);
                const canJoinThisTeam = isUserMember && !userTeamId && hasSlot && (status === 'WAITING' || status === 'REGISTRATION_CLOSED');
                const mine = team.id === userTeamId;

                return (
                  <div key={team.id} className={`flex flex-col notch lift ${mine ? 'bg-ink text-white' : 'bg-arena-surface'}`}>
                    {/* Club header: crest, name, captain, purse */}
                    <div className={`band ${mine ? 'band-pitch' : ''} px-5 pt-5 pb-4`}>
                      <div className="flex items-start gap-4">
                        <TeamCrest name={team.name} size={44} />
                        <div className="min-w-0 flex-1">
                          {mine && (
                            <span className="inline-block mb-1 px-2 py-0.5 rounded-full bg-arena-green text-white font-cond text-[11px] font-bold uppercase tracking-[0.14em]">
                              Your Team
                            </span>
                          )}
                          <h3 className="font-display text-[28px] leading-[0.9] tracking-wide break-words">{team.name}</h3>
                          <p className="text-xs text-white/55 mt-1">
                            <span>Captain: </span>
                            <strong className="text-white font-semibold">{team.captainUsername}</strong>
                          </p>
                        </div>
                      </div>
                      <div className="mt-4 flex items-end justify-between">
                        <span className="kicker">Purse Balance</span>
                        <span className="font-display text-3xl leading-none text-signal">${team.purse.toFixed(1)}M</span>
                      </div>
                    </div>

                    {/* Roster of Managers */}
                    <div className="flex-1 px-5 py-4">
                      <div className="flex items-center justify-between mb-2">
                        <span className={`kicker ${mine ? '!text-white/55' : ''}`}>Roster</span>
                        <span className={`font-cond text-xs font-semibold ${mine ? 'text-white/55' : 'text-arena-muted'}`}>
                          {team.members.length} / {settings?.maxMembersPerTeam ?? 1} Managers
                        </span>
                      </div>
                      <div className={mine ? 'ledger ledger-dark' : 'ledger'}>
                        {team.members.map((tm: any) => (
                          <div key={tm.userId} className="flex items-center justify-between py-1.5 text-sm">
                            <span className="font-medium">{tm.username}</span>
                            <span className={`font-cond text-[11px] uppercase font-bold tracking-[0.12em] ${mine ? 'text-signal' : 'text-arena-green'}`}>
                              {tm.role}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Team Action Bar */}
                    {(canJoinThisTeam || (mine && (status === 'WAITING' || status === 'REGISTRATION_CLOSED'))) && (
                      <div className="px-5 pb-5 space-y-2">
                        {canJoinThisTeam && (
                          <button
                            onClick={() => handleJoinTeam(team.id)}
                            disabled={actionLoading}
                            className={`${btn} w-full h-10 bg-ink text-white hover:bg-arena-green transition-colors`}
                          >
                            Join Collaborative Team
                          </button>
                        )}

                        {mine && (status === 'WAITING' || status === 'REGISTRATION_CLOSED') && (
                          <button
                            onClick={() => handleLeaveTeam(team.id)}
                            disabled={actionLoading}
                            className={`${btn} w-full h-10 border border-arena-rose/70 text-signal-danger hover:bg-arena-rose hover:text-white transition-colors`}
                          >
                            Leave Team
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Participants */}
      {activeTab === 'participants' && (
        <div>
          <SectionTitle title="Room Participants" meta={`${members.length}`} />

          <div className="ledger">
            {members.map((m: any) => (
              <div key={m.userId} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-ink text-white flex items-center justify-center font-cond text-xs font-bold tracking-wider">
                    {m.username.substring(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <span className="text-sm font-semibold text-ink block">{m.username}</span>
                    <span className="text-[11px] text-arena-muted">
                      Joined {new Date(m.joinedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-4 pl-12 sm:pl-0">
                  {m.teamName ? (
                    <span className="flex items-center gap-2 text-sm text-ink">
                      <TeamCrest name={m.teamName} size={18} />
                      <span>
                        Team: <strong className="font-semibold">{m.teamName}</strong>
                      </span>
                    </span>
                  ) : (
                    <span className="text-xs text-arena-muted italic">Free Agent (No Team)</span>
                  )}

                  <span
                    className={`px-2 py-0.5 rounded-full font-cond text-[11px] font-bold uppercase tracking-[0.12em] ${
                      m.role === 'ADMIN' ? 'bg-ink text-white' : 'border border-hairline-soft text-arena-muted'
                    }`}
                  >
                    {m.role}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: Auction Rules & Configuration: a three-column rule sheet */}
      {activeTab === 'rules' && settings && (
        <div className="grid grid-cols-1 md:grid-cols-3 border-t-2 border-ink">
          {[
            {
              title: 'Financial Structure',
              rows: [
                ['Initial Team Purse', `$${settings.initialPurse}M`],
                ['Minimum Bid Increment', `$${settings.bidIncrement}M`],
                ['Unsold Players Allowed Return', settings.allowUnsoldReturn ? 'Yes' : 'No'],
              ],
            },
            {
              title: 'Auction Timing',
              rows: [
                ['Players Per Round', `${settings.playersPerRound} players`],
                ['Countdown Timer', `${settings.baseCountdownSeconds}s`],
                ['Anti-Sniping Buffer', `+${settings.antiSnipingExtensionSeconds}s if bid in last ${settings.antiSnipingSeconds}s`],
              ],
            },
            {
              title: 'Squad & Tournament',
              rows: [
                ['Target Squad Capacity', `${settings.squadSize} players`],
                ['Trading Window', `${settings.tradingDurationMinutes} minutes`],
                ['Tournament Format', settings.tournamentFormat.replace('_', ' ')],
              ],
            },
          ].map((col, i) => (
            <div key={col.title} className={`py-5 md:px-6 ${i > 0 ? 'border-t md:border-t-0 md:border-l border-hairline-soft' : 'md:pl-0'}`}>
              <h3 className="flex items-baseline gap-2 mb-3">
                <span className="font-cond text-sm font-bold text-arena-green">{String(i + 1).padStart(2, '0')}</span>
                <span className="font-display text-2xl leading-none tracking-wide">{col.title}</span>
              </h3>
              <dl className="ledger text-sm">
                {col.rows.map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4 py-2">
                    <dt className="text-arena-muted">{label}:</dt>
                    <dd className="font-semibold text-ink text-right">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: Admin Headquarters */}
      {activeTab === 'admin' && isCurrentUserAdmin && (
        <div className="space-y-6">
          <div>
            <SectionTitle title="Room Administrator Controls" meta="Admin only" className="!mb-2" />
            <p className="text-sm text-arena-muted">
              Manage room registration lifecycle, regenerate invitation codes, and control participants.
            </p>
          </div>

          <div className="grid lg:grid-cols-2 gap-x-10 gap-y-8">
          {/* Section: Lifecycle Status */}
          <section className="space-y-4 border-t border-hairline-soft pt-4">
            <h3 className="kicker !text-ink">
              Room Lifecycle Control (Current: <span className="text-arena-green">{status}</span>)
            </h3>

            <div className="flex flex-wrap gap-3">
              {status === 'WAITING' && (
                <button
                  onClick={() => handleUpdateStatus('REGISTRATION_CLOSED')}
                  disabled={actionLoading}
                  className={`${btn} h-10 px-5 bg-arena-rose text-white`}
                >
                  Close Registration
                </button>
              )}

              {status === 'REGISTRATION_CLOSED' && (
                <>
                  <button
                    onClick={() => handleUpdateStatus('WAITING')}
                    disabled={actionLoading}
                    className={`${btn} h-10 px-5 border border-hairline text-ink hover:border-ink`}
                  >
                    Reopen Registration
                  </button>

                  <button
                    onClick={() => handleUpdateStatus('AUCTION_READY')}
                    disabled={actionLoading || teams.length < 2}
                    className={`${btn} h-10 px-5 bg-ink text-white hover:bg-arena-green disabled:opacity-40`}
                  >
                    Mark Auction Ready ({teams.length}/2+ Teams)
                  </button>
                </>
              )}

              {status === 'AUCTION_READY' && (
                <button
                  onClick={() => handleUpdateStatus('REGISTRATION_CLOSED')}
                  disabled={actionLoading}
                  className={`${btn} h-10 px-5 border border-hairline text-arena-muted hover:text-ink`}
                >
                  Return to Registration Closed
                </button>
              )}

            </div>
          </section>

          {/* Section: Invitation Code Management */}
          <section className="space-y-3 border-t border-hairline-soft pt-4">
            <h3 className="kicker !text-ink">
              Invitation Code: <span className="font-display text-lg tracking-[0.2em] text-arena-green">{code}</span>
            </h3>
            <p className="text-xs text-arena-muted">
              Regenerating will revoke access for any users who haven&apos;t joined using the current code.
            </p>
            <button
              onClick={handleRegenerateCode}
              disabled={actionLoading}
              className={`${btn} h-10 px-4 border border-hairline text-ink flex items-center gap-2 hover:border-ink`}
            >
              <Retry className="w-3.5 h-3.5" />
              <span>Regenerate Room Code</span>
            </button>
          </section>

          {/* Section: Manage Participants */}
          <section className="space-y-3 border-t border-hairline-soft pt-4">
            <h3 className="kicker !text-ink">
              Participant Management
            </h3>
            <div className="ledger">
              {members
                .filter((m: any) => m.userId !== roomData.adminId)
                .map((m: any) => (
                  <div key={m.userId} className="py-2.5 flex items-center justify-between">
                    <div>
                      <span className="text-sm font-semibold text-ink block">{m.username}</span>
                      <span className="text-[11px] text-arena-muted">
                        {m.teamName ? `In ${m.teamName}` : 'Free Agent'}
                      </span>
                    </div>
                    <button
                      onClick={() => handleRemoveMember(m.userId)}
                      disabled={actionLoading}
                      className="p-2 text-arena-muted hover:text-arena-rose transition-colors rounded-full"
                      title="Remove participant"
                      aria-label="Remove participant"
                    >
                      <Trash className="w-4 h-4" />
                    </button>
                  </div>
                ))}
            </div>
          </section>

          {/* Section: Close Room */}
          <section className="space-y-3 border-t-2 border-arena-rose pt-4">
            <h3 className="kicker !text-arena-rose">Close Room</h3>
            <p className="text-xs text-arena-muted">
              Deletes this room and everything in it (teams, squads, auction history, trades, lineups, tournament
              results and chat). This cannot be undone.
            </p>
            <button
              onClick={handleCloseRoom}
              disabled={actionLoading}
              className={`${btn} h-10 px-4 border border-arena-rose text-arena-rose hover:bg-arena-rose hover:text-white flex items-center gap-2 transition-colors disabled:opacity-50`}
            >
              <Trash className="w-3.5 h-3.5" />
              <span>Close Room</span>
            </button>
          </section>
          </div>
        </div>
      )}

      {/* Create Team Modal */}
      {showCreateTeamModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-canvas max-w-md w-full notch animate-rise">
            <div className="band band-pitch flex items-center justify-between px-6 py-4">
              <h3 className="font-display text-3xl leading-none tracking-wide">
                FOUND A NEW FRANCHISE
              </h3>
              <button
                onClick={() => setShowCreateTeamModal(false)}
                className="text-white/60 hover:text-white"
                aria-label="Close"
              >
                <Close className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
            {teamModalError && (
              <div className="px-3 py-2 border-l-4 border-arena-rose bg-arena-rose/5 text-arena-rose text-xs">
                {teamModalError}
              </div>
            )}

            <form onSubmit={handleCreateTeam} className="space-y-4">
              <div>
                <label className="kicker block mb-1.5">
                  Franchise Name *
                </label>
                <div className="flex items-center gap-3">
                  <TeamCrest name={newTeamName.trim() || '?'} size={34} />
                  <input
                    type="text"
                    required
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder="e.g. Royal Madrid FC or Gunners XI"
                    className="flex-1 min-w-0 h-11 px-4 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-ink"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-y border-hairline-soft py-3 text-sm text-arena-muted">
                <span>Starting Purse:</span> <strong className="font-display text-2xl leading-none text-arena-green">${settings?.initialPurse ?? 100}M</strong>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateTeamModal(false)}
                  className="px-4 h-10 rounded-full font-cond text-sm font-semibold uppercase tracking-[0.12em] text-arena-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !newTeamName.trim()}
                  className={`${btn} h-10 px-5 bg-arena-green text-white hover:bg-arena-green-hover disabled:opacity-50`}
                >
                  {actionLoading ? <Spinner className="w-3.5 h-3.5 animate-spin" /> : 'Confirm Franchise'}
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

      {/* Room Chat Drawer */}
      <RoomChatDrawer
        roomCode={code}
        roomId={roomData?.id}
        isOpen={showChatDrawer}
        onClose={() => {
          setShowChatDrawer(false);
          setChatUnreadCount(0);
        }}
        currentUserId={currentUserMembership?.userId}
      />
      </div>
    </div>
  );
}
