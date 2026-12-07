'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Trophy,
  Users,
  Shield,
  Coins,
  Clock,
  Repeat,
  Copy,
  Check,
  AlertCircle,
  Loader2,
  Lock,
  Globe,
  Settings,
  PlusCircle,
  LogOut,
  RefreshCw,
  Trash2,
  UserCheck,
  ChevronRight,
  Flame,
  MessageSquare,
  ArrowLeftRight,
} from 'lucide-react';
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
      <div className="min-h-[75vh] flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-arena-cyan animate-spin" />
        <span className="text-xs text-arena-muted uppercase tracking-wider font-semibold">
          Synchronizing Room Lobby #{code}...
        </span>
      </div>
    );
  }

  if (error || !roomData) {
    return (
      <div className="max-w-md mx-auto my-16 p-8 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
        <AlertCircle className="w-12 h-12 text-arena-rose mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white uppercase font-display">Arena Unavailable</h2>
        <p className="text-xs text-arena-muted mt-2 mb-6">{error || 'Could not locate this room'}</p>
        <Link
          href="/rooms/browse"
          className="px-5 py-2.5 rounded-xl bg-arena-cyan text-arena-dark font-bold text-xs uppercase"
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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <ConnectionStatusBanner
        status={connectionStatus}
        reconnectAttempt={reconnectAttempt}
        onReconnect={() => getClientSocket().connect()}
      />
      <PhaseBanner code={code} roomId={roomData?.id} pagePhases={['LOBBY']} />
      {/* Lobby Header Card */}
      <div className="bg-gradient-to-r from-arena-card via-arena-surface to-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 shadow-card-depth space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="flex items-center gap-3 mb-2 flex-wrap">
              <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold bg-arena-dark border border-arena-cyan/30 text-arena-cyan">
                #{code}
                <button onClick={handleCopyCode} title="Copy Code" className="hover:text-white ml-1">
                  {copied ? <Check className="w-3.5 h-3.5 text-arena-green" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </span>

              <span className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase bg-arena-surface border border-arena-cardBorder text-arena-muted">
                {visibility === 'PUBLIC' ? <Globe className="w-3 h-3 text-arena-cyan" /> : <Lock className="w-3 h-3 text-arena-rose" />}
                <span>{visibility}</span>
              </span>

              <span
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${
                  status === 'WAITING'
                    ? 'bg-arena-green/10 border-arena-green/30 text-arena-green'
                    : status === 'REGISTRATION_CLOSED'
                    ? 'bg-arena-rose/10 border-arena-rose/30 text-arena-rose'
                    : status === 'AUCTION_READY'
                    ? 'bg-arena-gold/10 border-arena-gold/30 text-arena-gold shadow-gold-glow animate-pulse'
                    : 'bg-arena-cyan/10 border-arena-cyan/30 text-arena-cyan'
                }`}
              >
                {status.replace('_', ' ')}
              </span>
            </div>

            <h1 className="text-2xl sm:text-4xl font-black text-white font-display uppercase tracking-wide">
              {name}
            </h1>
            <p className="text-xs sm:text-sm text-arena-muted mt-1 max-w-2xl">
              {description || 'IPL-style football auction room & squad building arena.'}
            </p>
          </div>

          {/* User Status / Action Button */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            {!isUserMember ? (
              <button
                onClick={handleJoinRoom}
                disabled={actionLoading || status !== 'WAITING'}
                className="px-6 py-3 rounded-xl bg-arena-cyan text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-cyan-glow flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                <span>{status === 'WAITING' ? 'Join Arena Room' : 'Registration Closed'}</span>
              </button>
            ) : userTeam ? (
              <div className="bg-arena-dark/80 border border-arena-cyan/40 rounded-xl p-3 flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-arena-cyan/10 border border-arena-cyan/30 flex items-center justify-center text-arena-cyan font-bold font-display text-lg">
                  {userTeam.name.substring(0, 2).toUpperCase()}
                </div>
                <div>
                  <span className="text-[10px] text-arena-muted uppercase block">My Franchise</span>
                  <span className="text-sm font-bold text-white">{userTeam.name}</span>
                </div>
                <div className="border-l border-arena-cardBorder pl-3">
                  <span className="text-[10px] text-arena-muted uppercase block">Purse</span>
                  <span className="text-sm font-black text-arena-green font-display">
                    ${userTeam.purse.toFixed(1)}M
                  </span>
                </div>
              </div>
            ) : canFormTeam ? (
              <button
                onClick={() => setShowCreateTeamModal(true)}
                className="px-6 py-3 rounded-xl bg-arena-green text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-green-glow flex items-center justify-center gap-2"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Found A Franchise</span>
              </button>
            ) : null}

            {userTeam && (
              <div className="flex items-center gap-2">
                <Link
                  href={`/rooms/${code}/squad`}
                  className="px-3.5 py-2.5 rounded-xl bg-arena-surface hover:bg-arena-cardBorder border border-arena-cardBorder text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all"
                >
                  <Users className="w-3.5 h-3.5 text-arena-cyan" />
                  <span>Squad HQ</span>
                </Link>
                <Link
                  href={`/rooms/${code}/lineup`}
                  className="px-3.5 py-2.5 rounded-xl bg-arena-surface hover:bg-arena-cardBorder border border-arena-cardBorder text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all"
                >
                  <Shield className="w-3.5 h-3.5 text-arena-gold" />
                  <span>Final XI Pitch</span>
                </Link>
              </div>
            )}

            {isUserMember && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <Link
                  href={`/rooms/${code}/trading`}
                  className="px-3.5 py-2.5 rounded-xl bg-arena-surface hover:bg-arena-cardBorder border border-arena-cyan/40 text-arena-cyan font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>Transfer Market</span>
                </Link>
                <Link
                  href={`/rooms/${code}/tournament`}
                  className="px-3.5 py-2.5 rounded-xl bg-arena-surface hover:bg-arena-cardBorder border border-arena-gold/40 text-arena-gold font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all shadow-gold-glow/20"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Tournament Arena</span>
                </Link>
                <button
                  onClick={() => setShowChatDrawer(true)}
                  className="px-3.5 py-2.5 rounded-xl bg-arena-surface hover:bg-arena-cardBorder border border-arena-cyan/40 text-arena-cyan font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all relative"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Room Chat</span>
                  {chatUnreadCount > 0 && (
                    <span className="w-4 h-4 rounded-full bg-arena-cyan text-arena-dark text-[10px] font-extrabold flex items-center justify-center animate-pulse">
                      {chatUnreadCount}
                    </span>
                  )}
                </button>
                <Link
                  href={`/rooms/${code}/chat`}
                  className="p-2.5 rounded-xl bg-arena-surface hover:bg-arena-cardBorder border border-arena-cardBorder text-arena-muted hover:text-white text-xs transition-all hidden sm:flex"
                  title="Full Screen Chat"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}

            {(status === 'AUCTION_READY' || status === 'AUCTION_ACTIVE' || status === 'TRADING') && (
              <Link
                href={`/rooms/${code}/auction`}
                className="px-6 py-3 rounded-xl bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-gold-glow hover:bg-white transition-all animate-pulse"
              >
                <Flame className="w-4 h-4" />
                <span>Enter Live Auction Arena</span>
              </Link>
            )}
          </div>
        </div>

        {/* Room Metrics Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t border-arena-cardBorder/60">
          <div className="bg-arena-dark/40 rounded-xl p-3 border border-arena-cardBorder/40">
            <span className="text-[10px] uppercase font-bold text-arena-muted block">Franchises</span>
            <span className="text-lg font-black text-white font-display">
              {teams.length} / {maxTeams}
            </span>
          </div>

          <div className="bg-arena-dark/40 rounded-xl p-3 border border-arena-cardBorder/40">
            <span className="text-[10px] uppercase font-bold text-arena-muted block">Participants</span>
            <span className="text-lg font-black text-arena-cyan font-display">
              {members.length} Managers
            </span>
          </div>

          <div className="bg-arena-dark/40 rounded-xl p-3 border border-arena-cardBorder/40">
            <span className="text-[10px] uppercase font-bold text-arena-muted block">Starting Purse</span>
            <span className="text-lg font-black text-arena-green font-display">
              ${settings?.initialPurse ?? 100}M
            </span>
          </div>

          <div className="bg-arena-dark/40 rounded-xl p-3 border border-arena-cardBorder/40">
            <span className="text-[10px] uppercase font-bold text-arena-muted block">Round Composition</span>
            <span className="text-lg font-black text-arena-gold font-display">
              {settings?.playersPerRound ?? 7} Players/Lot
            </span>
          </div>
        </div>
      </div>

      {/* Ready To Start: the auction begins as soon as every franchise is ready */}
      {isUserMember && inLobby && (
        <div className="bg-arena-card border border-arena-green/30 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-arena-green" />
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
                Waiting for: <span className="text-white">{notReadyNames.join(', ')}</span>
              </p>
            )}
          </div>
          {teams.length >= 2 && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs text-arena-muted">
                Ready{' '}
                <strong className="font-mono text-white">
                  {readyVotes ? `${readyVotes.yes}/${readyVotes.needed}` : '–'}
                </strong>
              </span>
              {userTeamId ? (
                <button
                  type="button"
                  onClick={handleReadyVote}
                  title={myTeamReady ? "Click again to withdraw your franchise's ready vote." : undefined}
                  className={`px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider border transition-all ${
                    myTeamReady
                      ? 'bg-arena-green/20 border-arena-green text-arena-green'
                      : 'bg-arena-green border-arena-green text-arena-dark shadow-green-glow hover:bg-white'
                  }`}
                >
                  {myTeamReady ? 'Ready ✓' : "I'm Ready"}
                </button>
              ) : (
                <span className="text-[11px] text-arena-muted italic">Only franchise members vote</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tabs Navigation */}
      <div className="border-b border-arena-cardBorder flex items-center gap-3 overflow-x-auto pb-1">
        <button
          onClick={() => setActiveTab('teams')}
          className={`px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 ${
            activeTab === 'teams'
              ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
              : 'text-arena-muted hover:text-white'
          }`}
        >
          <Shield className="w-4 h-4" />
          <span>Franchises ({teams.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('participants')}
          className={`px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 ${
            activeTab === 'participants'
              ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
              : 'text-arena-muted hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Participants ({members.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('rules')}
          className={`px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 ${
            activeTab === 'rules'
              ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
              : 'text-arena-muted hover:text-white'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Rules & Configuration</span>
        </button>

        {isCurrentUserAdmin && (
          <button
            onClick={() => setActiveTab('admin')}
            className={`px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 ${
              activeTab === 'admin'
                ? 'bg-arena-gold text-arena-dark shadow-gold-glow'
                : 'text-arena-gold/80 hover:text-arena-gold'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>Admin Headquarters</span>
          </button>
        )}
      </div>

      {/* TAB 1: Teams & Franchises */}
      {activeTab === 'teams' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white uppercase font-display flex items-center gap-2">
              <span>Registered Franchises</span>
              <span className="text-xs text-arena-muted font-normal lowercase">
                ({teams.length} of {maxTeams} formed)
              </span>
            </h2>

            {canFormTeam && (
              <button
                onClick={() => setShowCreateTeamModal(true)}
                className="px-4 py-2 rounded-xl bg-arena-green text-arena-dark font-black text-xs uppercase flex items-center gap-1.5 shadow-green-glow"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Found Team</span>
              </button>
            )}
          </div>

          {teams.length === 0 ? (
            <div className="p-12 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
              <Shield className="w-12 h-12 text-arena-muted mx-auto mb-3" />
              <h3 className="text-base font-bold text-white">No Franchises Founded Yet</h3>
              <p className="text-xs text-arena-muted mt-1 mb-4">
                Be the first manager to create a franchise in this arena!
              </p>
              {canFormTeam && (
                <button
                  onClick={() => setShowCreateTeamModal(true)}
                  className="px-5 py-2.5 rounded-xl bg-arena-green text-arena-dark font-bold text-xs uppercase"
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

                return (
                  <div
                    key={team.id}
                    className={`bg-arena-card border rounded-2xl p-6 flex flex-col justify-between transition-all ${
                      team.id === userTeamId ? 'border-arena-cyan/60 shadow-cyan-glow' : 'border-arena-cardBorder'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-arena-surface to-arena-card border border-arena-cardBorder flex items-center justify-center font-display font-black text-xl text-white">
                          {team.name.substring(0, 2).toUpperCase()}
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] uppercase text-arena-muted block">Purse Balance</span>
                          <span className="text-lg font-black text-arena-green font-display">
                            ${team.purse.toFixed(1)}M
                          </span>
                        </div>
                      </div>

                      <h3 className="text-xl font-bold text-white font-display mb-1 flex items-center gap-2">
                        <span>{team.name}</span>
                        {team.id === userTeamId && (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-arena-cyan/20 text-arena-cyan border border-arena-cyan/30">
                            Your Team
                          </span>
                        )}
                      </h3>

                      <div className="text-xs text-arena-muted mb-4">
                        <span>Captain: </span>
                        <strong className="text-arena-gold">{team.captainUsername}</strong>
                      </div>

                      {/* Roster of Managers */}
                      <div className="bg-arena-surface/60 rounded-xl p-3 border border-arena-cardBorder/40 mb-4">
                        <div className="flex items-center justify-between text-[11px] text-arena-muted mb-2">
                          <span className="uppercase font-semibold">Roster</span>
                          <span>
                            {team.members.length} / {settings?.maxMembersPerTeam ?? 1} Managers
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {team.members.map((tm: any) => (
                            <div key={tm.userId} className="flex items-center justify-between text-xs">
                              <span className="text-white font-medium">{tm.username}</span>
                              <span className="text-[10px] text-arena-gold uppercase font-bold">
                                {tm.role}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Team Action Bar */}
                    <div className="border-t border-arena-cardBorder/60 pt-4 space-y-2">
                      {canJoinThisTeam && (
                        <button
                          onClick={() => handleJoinTeam(team.id)}
                          disabled={actionLoading}
                          className="w-full py-2.5 rounded-xl bg-arena-surface border border-arena-cyan/40 hover:bg-arena-cyan hover:text-arena-dark text-white text-xs font-bold uppercase tracking-wider transition-all"
                        >
                          Join Collaborative Team
                        </button>
                      )}

                      {team.id === userTeamId && (status === 'WAITING' || status === 'REGISTRATION_CLOSED') && (
                        <button
                          onClick={() => handleLeaveTeam(team.id)}
                          disabled={actionLoading}
                          className="w-full py-2 rounded-xl bg-arena-rose/10 border border-arena-rose/30 hover:bg-arena-rose hover:text-white text-arena-rose text-xs font-bold uppercase tracking-wider transition-all"
                        >
                          Leave Team
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Participants */}
      {activeTab === 'participants' && (
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6">
          <h2 className="text-lg font-bold text-white uppercase font-display mb-4">
            Room Participants ({members.length})
          </h2>

          <div className="divide-y divide-arena-cardBorder/60">
            {members.map((m: any) => (
              <div key={m.userId} className="py-3.5 flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-arena-cyan/30 to-arena-purple/30 flex items-center justify-center text-xs font-bold text-arena-cyan">
                    {m.username.substring(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <span className="text-sm font-bold text-white block">{m.username}</span>
                    <span className="text-[10px] text-arena-muted">
                      Joined {new Date(m.joinedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                <div className="flex items-center space-x-4">
                  {m.teamName ? (
                    <span className="px-2.5 py-1 rounded-lg bg-arena-surface border border-arena-cardBorder text-xs text-white">
                      Team: <strong className="text-arena-cyan">{m.teamName}</strong>
                    </span>
                  ) : (
                    <span className="text-xs text-arena-muted italic">Free Agent (No Team)</span>
                  )}

                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      m.role === 'ADMIN'
                        ? 'bg-arena-gold/10 border border-arena-gold/30 text-arena-gold'
                        : 'bg-arena-surface border border-arena-cardBorder text-arena-muted'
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

      {/* TAB 4: Auction Rules & Configuration */}
      {activeTab === 'rules' && settings && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6">
            <Coins className="w-6 h-6 text-arena-gold mb-3" />
            <h3 className="text-base font-bold text-white font-display uppercase mb-1">Financial Structure</h3>
            <div className="space-y-2 text-xs text-arena-muted mt-3">
              <div className="flex justify-between"><span>Initial Team Purse:</span> <strong className="text-white">${settings.initialPurse}M</strong></div>
              <div className="flex justify-between"><span>Minimum Bid Increment:</span> <strong className="text-white">${settings.bidIncrement}M</strong></div>
              <div className="flex justify-between"><span>Unsold Players Allowed Return:</span> <strong className="text-white">{settings.allowUnsoldReturn ? 'Yes' : 'No'}</strong></div>
            </div>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6">
            <Clock className="w-6 h-6 text-arena-rose mb-3" />
            <h3 className="text-base font-bold text-white font-display uppercase mb-1">Auction Timing</h3>
            <div className="space-y-2 text-xs text-arena-muted mt-3">
              <div className="flex justify-between"><span>Players Per Round:</span> <strong className="text-arena-cyan font-bold">{settings.playersPerRound} players</strong></div>
              <div className="flex justify-between"><span>Countdown Timer:</span> <strong className="text-white">{settings.baseCountdownSeconds}s</strong></div>
              <div className="flex justify-between"><span>Anti-Sniping Buffer:</span> <strong className="text-white">+{settings.antiSnipingExtensionSeconds}s if bid in last {settings.antiSnipingSeconds}s</strong></div>
            </div>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6">
            <Repeat className="w-6 h-6 text-arena-purple mb-3" />
            <h3 className="text-base font-bold text-white font-display uppercase mb-1">Squad & Tournament</h3>
            <div className="space-y-2 text-xs text-arena-muted mt-3">
              <div className="flex justify-between"><span>Target Squad Capacity:</span> <strong className="text-white">{settings.squadSize} players</strong></div>
              <div className="flex justify-between"><span>Trading Window:</span> <strong className="text-white">{settings.tradingDurationMinutes} minutes</strong></div>
              <div className="flex justify-between"><span>Tournament Format:</span> <strong className="text-white">{settings.tournamentFormat.replace('_', ' ')}</strong></div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Admin Headquarters */}
      {activeTab === 'admin' && isCurrentUserAdmin && (
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 space-y-8">
          <div>
            <h2 className="text-xl font-black text-white font-display uppercase tracking-wide flex items-center gap-2">
              <Settings className="w-5 h-5 text-arena-gold" />
              <span>Room Administrator Controls</span>
            </h2>
            <p className="text-xs text-arena-muted mt-1">
              Manage room registration lifecycle, regenerate invitation codes, and control participants.
            </p>
          </div>

          {/* Section: Lifecycle Status */}
          <div className="bg-arena-surface/60 border border-arena-cardBorder rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Room Lifecycle Control (Current: <span className="text-arena-cyan">{status}</span>)
            </h3>

            <div className="flex flex-wrap gap-3">
              {status === 'WAITING' && (
                <button
                  onClick={() => handleUpdateStatus('REGISTRATION_CLOSED')}
                  disabled={actionLoading}
                  className="px-5 py-2.5 rounded-xl bg-arena-rose text-white font-bold text-xs uppercase"
                >
                  Close Registration
                </button>
              )}

              {status === 'REGISTRATION_CLOSED' && (
                <>
                  <button
                    onClick={() => handleUpdateStatus('WAITING')}
                    disabled={actionLoading}
                    className="px-5 py-2.5 rounded-xl bg-arena-surface border border-arena-cardBorder text-white font-bold text-xs uppercase hover:border-arena-cyan"
                  >
                    Reopen Registration
                  </button>

                  <button
                    onClick={() => handleUpdateStatus('AUCTION_READY')}
                    disabled={actionLoading || teams.length < 2}
                    className="px-5 py-2.5 rounded-xl bg-arena-gold text-arena-dark font-black text-xs uppercase shadow-gold-glow disabled:opacity-40"
                  >
                    Mark Auction Ready ({teams.length}/2+ Teams)
                  </button>
                </>
              )}

              {status === 'AUCTION_READY' && (
                <button
                  onClick={() => handleUpdateStatus('REGISTRATION_CLOSED')}
                  disabled={actionLoading}
                  className="px-5 py-2.5 rounded-xl bg-arena-surface border border-arena-cardBorder text-arena-muted hover:text-white font-bold text-xs uppercase"
                >
                  Return to Registration Closed
                </button>
              )}

            </div>
          </div>

          {/* Section: Invitation Code Management */}
          <div className="bg-arena-surface/60 border border-arena-cardBorder rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Invitation Code: <span className="font-mono text-arena-cyan font-bold">{code}</span>
            </h3>
            <p className="text-xs text-arena-muted">
              Regenerating will revoke access for any users who haven&apos;t joined using the current code.
            </p>
            <button
              onClick={handleRegenerateCode}
              disabled={actionLoading}
              className="px-4 py-2 rounded-xl bg-arena-surface border border-arena-cardBorder text-white text-xs font-bold uppercase flex items-center gap-2 hover:border-arena-cyan"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Regenerate Room Code</span>
            </button>
          </div>

          {/* Section: Manage Participants */}
          <div className="bg-arena-surface/60 border border-arena-cardBorder rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Participant Management
            </h3>
            <div className="divide-y divide-arena-cardBorder/40">
              {members
                .filter((m: any) => m.userId !== roomData.adminId)
                .map((m: any) => (
                  <div key={m.userId} className="py-2.5 flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-white block">{m.username}</span>
                      <span className="text-[10px] text-arena-muted">
                        {m.teamName ? `In ${m.teamName}` : 'Free Agent'}
                      </span>
                    </div>
                    <button
                      onClick={() => handleRemoveMember(m.userId)}
                      disabled={actionLoading}
                      className="p-2 text-arena-muted hover:text-arena-rose transition-colors rounded-lg"
                      title="Remove participant"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
            </div>
          </div>

          {/* Section: Close Room */}
          <div className="bg-arena-rose/5 border border-arena-rose/40 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-arena-rose uppercase tracking-wider">Close Room</h3>
            <p className="text-xs text-arena-muted">
              Deletes this room and everything in it (teams, squads, auction history, trades, lineups, tournament
              results and chat). This cannot be undone.
            </p>
            <button
              onClick={handleCloseRoom}
              disabled={actionLoading}
              className="px-4 py-2 rounded-xl bg-arena-rose/20 border border-arena-rose/50 text-arena-rose hover:bg-arena-rose hover:text-arena-dark text-xs font-bold uppercase flex items-center gap-2 transition-all disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Close Room</span>
            </button>
          </div>
        </div>
      )}

      {/* Create Team Modal */}
      {showCreateTeamModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl max-w-md w-full p-6 shadow-card-depth space-y-4">
            <div className="flex items-center justify-between border-b border-arena-cardBorder/60 pb-3">
              <h3 className="text-lg font-black text-white uppercase font-display">
                FOUND A NEW FRANCHISE
              </h3>
              <button
                onClick={() => setShowCreateTeamModal(false)}
                className="text-arena-muted hover:text-white text-xs"
              >
                ✕
              </button>
            </div>

            {teamModalError && (
              <div className="p-3 rounded-lg bg-arena-rose/10 border border-arena-rose/30 text-arena-rose text-xs">
                {teamModalError}
              </div>
            )}

            <form onSubmit={handleCreateTeam} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                  Franchise Name *
                </label>
                <input
                  type="text"
                  required
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="e.g. Royal Madrid FC or Gunners XI"
                  className="w-full px-4 py-2.5 rounded-xl bg-arena-surface border border-arena-cardBorder text-white text-xs focus:outline-none focus:border-arena-cyan"
                />
              </div>

              <div className="p-3 bg-arena-surface rounded-xl text-xs text-arena-muted">
                Starting Purse: <strong className="text-arena-green">${settings?.initialPurse ?? 100}M</strong>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateTeamModal(false)}
                  className="px-4 py-2 rounded-xl text-xs text-arena-muted hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !newTeamName.trim()}
                  className="px-5 py-2.5 rounded-xl bg-arena-green text-arena-dark font-black text-xs uppercase shadow-green-glow disabled:opacity-50"
                >
                  {actionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Confirm Franchise'}
                </button>
              </div>
            </form>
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
  );
}
