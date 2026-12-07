'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Trophy,
  Users,
  PlusCircle,
  Compass,
  ArrowRight,
  Shield,
  Clock,
  Sparkles,
  DollarSign,
  Activity,
  KeyRound,
  Loader2,
} from 'lucide-react';

export default function DashboardPage() {
  const router = useRouter();
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'joined' | 'created' | 'available' | 'teams'>('available');

  // Join Room by Code state
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/users/dashboard')
      .then((res) => {
        if (res.status === 401) {
          router.push('/login');
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (data && data.success) {
          setDashboardData(data.dashboard);
        } else if (data) {
          setError(data.error || 'Failed to load dashboard');
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [router]);

  const handleJoinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    router.push(`/rooms/${joinCode.trim().toUpperCase()}`);
  };

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center space-y-4">
        <Loader2 className="w-8 h-8 text-arena-cyan animate-spin" />
        <span className="text-sm font-semibold text-arena-muted uppercase tracking-wider">
          Entering Auction Headquarters...
        </span>
      </div>
    );
  }

  if (error || !dashboardData) {
    return (
      <div className="max-w-xl mx-auto my-16 p-8 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
        <Trophy className="w-12 h-12 text-arena-rose mx-auto mb-4" />
        <h2 className="text-xl font-bold text-white mb-2">Access Error</h2>
        <p className="text-sm text-arena-muted mb-6">{error || 'Please log in to continue'}</p>
        <Link
          href="/login"
          className="px-6 py-2.5 rounded-lg bg-arena-cyan text-arena-dark font-bold text-sm uppercase"
        >
          Go to Sign In
        </Link>
      </div>
    );
  }

  const { user, availableRooms, joinedRooms, createdRooms, teamMemberships, recentActivity } =
    dashboardData;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Top Banner / Welcome strip */}
      <div className="bg-gradient-to-r from-arena-card to-arena-surface border border-arena-cardBorder rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 shadow-card-depth">
        <div className="flex items-center space-x-4">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-arena-cyan to-arena-green p-[2px] shadow-cyan-glow">
            <div className="w-full h-full bg-arena-dark rounded-[14px] flex items-center justify-center text-xl font-black text-arena-cyan">
              {user.username.substring(0, 2).toUpperCase()}
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-black text-white font-display uppercase tracking-wide">
                MANAGER {user.username}
              </h1>
              <span className="px-2.5 py-0.5 rounded-full bg-arena-cyan/10 border border-arena-cyan/30 text-arena-cyan text-[10px] font-bold uppercase tracking-wider">
                {user.role}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-arena-muted mt-0.5">
              {user.bio || 'Tactical director & squad builder • Ready for the live draft'}
            </p>
          </div>
        </div>

        {/* Quick Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <Link
            href="/rooms/create"
            className="flex-1 md:flex-none px-4 py-2.5 rounded-xl bg-arena-green text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-green-glow flex items-center justify-center gap-1.5"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Create Room</span>
          </Link>

          {/* Join Private Room Code Form */}
          <form onSubmit={handleJoinByCode} className="flex-1 md:flex-none flex items-center">
            <div className="relative flex items-center">
              <KeyRound className="w-4 h-4 text-arena-muted absolute left-3 pointer-events-none" />
              <input
                type="text"
                placeholder="ROOM CODE"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                className="pl-9 pr-3 py-2 rounded-l-xl bg-arena-dark border border-arena-cardBorder text-xs text-white uppercase font-mono w-32 focus:outline-none focus:border-arena-cyan"
              />
              <button
                type="submit"
                className="px-3 py-2 bg-arena-cyan text-arena-dark font-bold text-xs uppercase rounded-r-xl hover:bg-white transition-colors"
              >
                Join
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-arena-card border border-arena-cardBorder rounded-xl p-5">
          <div className="flex items-center justify-between text-arena-muted mb-2">
            <span className="text-xs uppercase font-bold tracking-wider">Rooms Joined</span>
            <Trophy className="w-4 h-4 text-arena-cyan" />
          </div>
          <span className="text-2xl font-black text-white font-display">{joinedRooms.length}</span>
        </div>

        <div className="bg-arena-card border border-arena-cardBorder rounded-xl p-5">
          <div className="flex items-center justify-between text-arena-muted mb-2">
            <span className="text-xs uppercase font-bold tracking-wider">Rooms Created</span>
            <Sparkles className="w-4 h-4 text-arena-green" />
          </div>
          <span className="text-2xl font-black text-white font-display">{createdRooms.length}</span>
        </div>

        <div className="bg-arena-card border border-arena-cardBorder rounded-xl p-5">
          <div className="flex items-center justify-between text-arena-muted mb-2">
            <span className="text-xs uppercase font-bold tracking-wider">My Teams</span>
            <Users className="w-4 h-4 text-arena-gold" />
          </div>
          <span className="text-2xl font-black text-white font-display">{teamMemberships.length}</span>
        </div>

        <div className="bg-arena-card border border-arena-cardBorder rounded-xl p-5">
          <div className="flex items-center justify-between text-arena-muted mb-2">
            <span className="text-xs uppercase font-bold tracking-wider">Public Arenas</span>
            <Compass className="w-4 h-4 text-arena-rose" />
          </div>
          <span className="text-2xl font-black text-white font-display">{availableRooms.length}</span>
        </div>
      </div>

      {/* Tabs Section */}
      <div className="space-y-4">
        <div className="flex items-center space-x-2 border-b border-arena-cardBorder pb-2 overflow-x-auto">
          <button
            onClick={() => setActiveTab('available')}
            className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
              activeTab === 'available'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-white'
            }`}
          >
            Available Arenas ({availableRooms.length})
          </button>
          <button
            onClick={() => setActiveTab('joined')}
            className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
              activeTab === 'joined'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-white'
            }`}
          >
            Joined Arenas ({joinedRooms.length})
          </button>
          <button
            onClick={() => setActiveTab('created')}
            className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
              activeTab === 'created'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-white'
            }`}
          >
            Created by Me ({createdRooms.length})
          </button>
          <button
            onClick={() => setActiveTab('teams')}
            className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
              activeTab === 'teams'
                ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                : 'text-arena-muted hover:text-white'
            }`}
          >
            Team Memberships ({teamMemberships.length})
          </button>
        </div>

        {/* Tab 1: Available Public Rooms */}
        {activeTab === 'available' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {availableRooms.length === 0 ? (
              <div className="col-span-full p-12 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
                <Compass className="w-10 h-10 text-arena-muted mx-auto mb-3" />
                <h3 className="text-base font-bold text-white">No Public Rooms Open Yet</h3>
                <p className="text-xs text-arena-muted mt-1 mb-4">
                  Be the pioneer and host the first auction room!
                </p>
                <Link
                  href="/rooms/create"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-arena-green text-arena-dark font-black text-xs uppercase"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Create An Arena Room</span>
                </Link>
              </div>
            ) : (
              availableRooms.map((room: any) => (
                <div
                  key={room.id}
                  className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 hover:border-arena-cyan/50 transition-all flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-xs font-bold text-arena-cyan">
                        #{room.code}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-arena-surface border border-arena-cardBorder text-arena-green">
                        {room.status}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-white font-display mb-1">{room.name}</h3>
                    <p className="text-xs text-arena-muted line-clamp-2 mb-4">
                      {room.description || 'Live football player bidding arena with custom settings.'}
                    </p>
                  </div>

                  <div className="border-t border-arena-cardBorder/60 pt-4 mt-auto">
                    <div className="flex items-center justify-between text-xs text-arena-muted mb-3">
                      <span>Teams: {room.teamCount} / {room.maxTeams}</span>
                      <span>Admin: {room.adminUsername}</span>
                    </div>
                    <Link
                      href={`/rooms/${room.code}`}
                      className="w-full py-2 px-3 rounded-xl bg-arena-surface border border-arena-cardBorder hover:border-arena-cyan text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <span>Enter Lobby</span>
                      <ArrowRight className="w-3.5 h-3.5 text-arena-cyan" />
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 2: Joined Rooms */}
        {activeTab === 'joined' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {joinedRooms.length === 0 ? (
              <div className="col-span-full p-12 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
                <Trophy className="w-10 h-10 text-arena-muted mx-auto mb-3" />
                <h3 className="text-base font-bold text-white">You haven&apos;t joined any rooms</h3>
                <p className="text-xs text-arena-muted mt-1">
                  Browse public rooms or join via invitation code above.
                </p>
              </div>
            ) : (
              joinedRooms.map((room: any) => (
                <div
                  key={room.id}
                  className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-xs font-bold text-arena-cyan">
                        #{room.code}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-arena-cyan/10 border border-arena-cyan/30 text-arena-cyan">
                        {room.role}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-white font-display mb-1">{room.name}</h3>
                    <p className="text-xs text-arena-muted mb-4">
                      My Team: <span className="text-white font-semibold">{room.teamName || 'None assigned yet'}</span>
                    </p>
                  </div>

                  <Link
                    href={`/rooms/${room.code}`}
                    className="w-full py-2 px-3 rounded-xl bg-arena-cyan text-arena-dark text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 hover:bg-white transition-colors"
                  >
                    <span>Open Arena</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Created Rooms */}
        {activeTab === 'created' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {createdRooms.length === 0 ? (
              <div className="col-span-full p-12 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
                <Sparkles className="w-10 h-10 text-arena-muted mx-auto mb-3" />
                <h3 className="text-base font-bold text-white">You haven&apos;t created any rooms</h3>
                <p className="text-xs text-arena-muted mt-1 mb-4">
                  Set up your own custom purse, rounds, and auction rules!
                </p>
                <Link
                  href="/rooms/create"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-arena-green text-arena-dark font-black text-xs uppercase"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Create Arena Now</span>
                </Link>
              </div>
            ) : (
              createdRooms.map((room: any) => (
                <div
                  key={room.id}
                  className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-xs font-bold text-arena-green">
                        #{room.code}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-arena-surface border border-arena-cardBorder text-arena-gold">
                        ADMIN
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-white font-display mb-1">{room.name}</h3>
                    <p className="text-xs text-arena-muted mb-4">
                      {room.visibility} &bull; {room.teamCount} Teams registered
                    </p>
                  </div>

                  <Link
                    href={`/rooms/${room.code}`}
                    className="w-full py-2 px-3 rounded-xl bg-arena-green text-arena-dark text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 hover:bg-white transition-colors"
                  >
                    <span>Manage Room</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 4: Team Memberships */}
        {activeTab === 'teams' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {teamMemberships.length === 0 ? (
              <div className="col-span-full p-12 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
                <Users className="w-10 h-10 text-arena-muted mx-auto mb-3" />
                <h3 className="text-base font-bold text-white">No Team Assignments Yet</h3>
                <p className="text-xs text-arena-muted mt-1">
                  Join a room to form an individual team or collaborate with friends.
                </p>
              </div>
            ) : (
              teamMemberships.map((tm: any) => (
                <div
                  key={tm.teamId}
                  className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs text-arena-muted uppercase">{tm.roomName}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-arena-gold/10 border border-arena-gold/30 text-arena-gold">
                        {tm.role}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-white font-display mb-2">{tm.teamName}</h3>
                    <div className="grid grid-cols-2 gap-2 p-3 bg-arena-surface rounded-xl text-center mb-4">
                      <div>
                        <span className="text-[10px] uppercase text-arena-muted block">Purse</span>
                        <span className="text-base font-black text-arena-green font-display">
                          ${tm.purse.toFixed(1)}M
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase text-arena-muted block">Players</span>
                        <span className="text-base font-black text-arena-cyan font-display">
                          {tm.playerCount}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Link
                    href={`/rooms/${tm.roomCode}`}
                    className="w-full py-2 px-3 rounded-xl bg-arena-surface border border-arena-cardBorder hover:border-arena-gold text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>View Team</span>
                    <ArrowRight className="w-3.5 h-3.5 text-arena-gold" />
                  </Link>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Recent Activity Stream */}
      {recentActivity.length > 0 && (
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6">
          <div className="flex items-center space-x-2 text-white font-display uppercase tracking-wider text-sm font-bold mb-4">
            <Activity className="w-4 h-4 text-arena-cyan" />
            <span>Recent Auction Arena Activity</span>
          </div>
          <div className="space-y-3">
            {recentActivity.map((act: any) => (
              <div
                key={act.id}
                className="flex items-center justify-between p-3 rounded-xl bg-arena-surface/60 border border-arena-cardBorder/50 text-xs"
              >
                <span className="text-white font-medium">{act.description}</span>
                <span className="text-arena-muted text-[11px]">
                  {new Date(act.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
