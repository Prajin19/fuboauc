'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Users,
  Shield,
  DollarSign,
  TrendingUp,
  Search,
  Filter,
  ArrowUpDown,
  ArrowLeft,
  Flame,
  Award,
  AlertCircle,
  ExternalLink,
  ChevronRight,
  Layers,
} from 'lucide-react';
import { TeamSquadDetails, SquadPlayerItem } from '@/modules/squad/types';
import { useRoomPhase } from '@/components/common/PhaseBanner';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';

export default function SquadDashboardPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params.code as string)?.toUpperCase();

  const [squadData, setSquadData] = useState<TeamSquadDetails | null>(null);
  // Leaves for the dashboard if the room is closed meanwhile.
  useRoomPhase(code, squadData?.roomId);
  const [validation, setValidation] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filters & Sorting
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [positionFilter, setPositionFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'price_desc' | 'name_asc'>('price_desc');
  const [selectedPlayer, setSelectedPlayer] = useState<SquadPlayerItem | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function loadSquad() {
      try {
        // 1. Get room details to identify the user's team
        const roomRes = await fetch(`/api/rooms/${code}`);
        const roomData = await roomRes.json();
        if (!roomRes.ok || !roomData.success) {
          throw new Error(roomData.error || 'Failed to load room details');
        }

        const teamId = roomData.room.currentUserMembership?.teamId || roomData.room.teams[0]?.id;
        if (!teamId) {
          throw new Error('No team found in this room. Please create or join a team first.');
        }

        // 2. Fetch squad for this team
        const squadRes = await fetch(`/api/rooms/${code}/teams/${teamId}/squad`);
        const squadJson = await squadRes.json();
        if (!squadRes.ok || !squadJson.success) {
          throw new Error(squadJson.error || 'Failed to load squad');
        }

        if (isMounted) {
          setSquadData(squadJson.squad);
          setValidation(squadJson.validation);
          setLoading(false);
        }
      } catch (err: any) {
        if (isMounted) {
          setError(err.message);
          setLoading(false);
        }
      }
    }

    loadSquad();

    return () => {
      isMounted = false;
    };
  }, [code]);

  if (loading) {
    return (
      <div className="min-h-screen bg-arena-dark flex flex-col items-center justify-center p-4">
        <div className="w-16 h-16 border-4 border-arena-cyan/30 border-t-arena-cyan rounded-full animate-spin mb-4" />
        <h2 className="text-xl font-bold font-display uppercase tracking-widest text-white">
          Loading Squad Roster
        </h2>
        <p className="text-xs text-arena-muted mt-2">Aggregating auction acquisitions and tactical metrics...</p>
      </div>
    );
  }

  if (error || !squadData) {
    return (
      <div className="min-h-screen bg-arena-dark flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-arena-card border border-arena-cardBorder rounded-2xl p-8 text-center shadow-card-depth">
          <AlertCircle className="w-12 h-12 text-arena-rose mx-auto mb-4" />
          <h2 className="text-xl font-bold text-white uppercase font-display">Squad Unavailable</h2>
          <p className="text-xs text-arena-muted my-4">{error || 'Could not locate team squad.'}</p>
          <Link
            href={`/rooms/${code}`}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-arena-cyan text-arena-dark font-bold text-xs uppercase"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Room Lobby
          </Link>
        </div>
      </div>
    );
  }

  const { teamName, stats, playersByGroup, allPlayers } = squadData;

  // Filter & Sort
  const filteredPlayers = allPlayers
    .filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.primaryPosition.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.nationality.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesPosition =
        positionFilter === 'ALL' ||
        p.positionGroup === positionFilter ||
        p.primaryPosition === positionFilter;

      return matchesSearch && matchesPosition;
    })
    .sort((a, b) => {
      if (sortBy === 'price_desc') return b.purchasePrice - a.purchasePrice;
      return a.name.localeCompare(b.name);
    });

  return (
    <div className="min-h-screen bg-[#060a12] text-white">
      {/* Top Header */}
      <header className="border-b border-arena-cardBorder/60 bg-arena-card/80 backdrop-blur-md sticky top-0 z-40 px-4 sm:px-8 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href={`/rooms/${code}`}
              className="p-2 rounded-lg bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-white transition-all"
              title="Return to Room Lobby"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-arena-cyan bg-arena-dark px-2 py-0.5 rounded border border-arena-cyan/30">
                  #{code}
                </span>
                <h1 className="text-xl sm:text-2xl font-black font-display uppercase tracking-wider text-white">
                  {teamName} • Squad Headquarters
                </h1>
              </div>
              <span className="text-xs text-arena-muted mt-0.5 block">
                Official Roster, Expenditure Audit, and Player Valuations
              </span>
            </div>
          </div>

          {/* Direct Navigation to Pitch Builder */}
          <Link
            href={`/rooms/${code}/lineup`}
            className="px-6 py-2.5 rounded-xl bg-arena-cyan text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-cyan-glow flex items-center gap-2"
          >
            <Shield className="w-4 h-4" />
            <span>Open Pitch Builder (Final XI)</span>
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-8 space-y-8">
        {/* Squad Metrics Dashboard Bar */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="bg-arena-card border border-arena-cardBorder p-4 rounded-2xl shadow-card-depth">
            <span className="text-[10px] text-arena-muted uppercase font-bold block">Squad Size</span>
            <span className="text-2xl font-black font-display text-white">
              {stats.totalPlayers} <span className="text-xs font-normal text-arena-muted">/ {stats.squadCapacity}</span>
            </span>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder p-4 rounded-2xl shadow-card-depth">
            <span className="text-[10px] text-arena-muted uppercase font-bold block">Available Slots</span>
            <span className="text-2xl font-black font-display text-arena-cyan">
              {stats.availableSlots}
            </span>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder p-4 rounded-2xl shadow-card-depth">
            <span className="text-[10px] text-arena-muted uppercase font-bold block">Total Spent</span>
            <span className="text-2xl font-black font-display text-arena-rose">
              ${stats.totalExpenditure.toFixed(1)}M
            </span>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder p-4 rounded-2xl shadow-card-depth">
            <span className="text-[10px] text-arena-muted uppercase font-bold block">Remaining Purse</span>
            <span className="text-2xl font-black font-display text-arena-green">
              ${stats.remainingPurse.toFixed(1)}M
            </span>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder p-4 rounded-2xl shadow-card-depth">
            <span className="text-[10px] text-arena-muted uppercase font-bold block">Squad Size</span>
            <span className="text-2xl font-black font-display text-arena-gold">
              {stats.totalPlayers} Players
            </span>
          </div>

          <div className="bg-arena-card border border-arena-cardBorder p-4 rounded-2xl shadow-card-depth">
            <span className="text-[10px] text-arena-muted uppercase font-bold block">Positional Balance</span>
            <span className="text-xs font-mono font-bold text-white block mt-1.5">
              {stats.goalkeepersCount}G • {stats.defendersCount}D • {stats.midfieldersCount}M • {stats.attackersCount}A
            </span>
          </div>
        </div>

        {/* Validation Warnings (if any) */}
        {validation && validation.warnings.length > 0 && (
          <div className="p-4 bg-arena-gold/10 border border-arena-gold/40 rounded-2xl text-arena-gold text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-[11px]">
              <AlertCircle className="w-4 h-4" />
              <span>Squad Composition Advisory:</span>
            </div>
            <ul className="list-disc list-inside space-y-0.5 text-[11px] opacity-90 pl-1">
              {validation.warnings.map((w: string, i: number) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Filters and Search Bar */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-arena-muted absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Search by player name, position, or nationality..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-arena-dark border border-arena-cardBorder rounded-xl text-white text-xs focus:outline-none focus:border-arena-cyan"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Position Filter Pills */}
            {['ALL', 'GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'ATTACKER'].map((pos) => (
              <button
                key={pos}
                onClick={() => setPositionFilter(pos)}
                className={`py-1.5 px-3 rounded-xl text-xs font-bold uppercase transition-all ${
                  positionFilter === pos
                    ? 'bg-arena-cyan text-arena-dark'
                    : 'bg-arena-surface text-arena-muted hover:text-white'
                }`}
              >
                {pos === 'ALL' ? 'All Roles' : pos}
              </button>
            ))}

            {/* Sorting Dropdown */}
            <select
              value={sortBy}
              onChange={(e: any) => setSortBy(e.target.value)}
              className="py-1.5 px-3 bg-arena-surface border border-arena-cardBorder rounded-xl text-xs text-white focus:outline-none font-bold"
            >
              <option value="price_desc">Highest Transfer Fee</option>
              <option value="name_asc">Alphabetical (A-Z)</option>
            </select>
          </div>
        </div>

        {/* Positional Sections View */}
        {positionFilter === 'ALL' && searchTerm === '' ? (
          <div className="space-y-8">
            {/* 1. Goalkeepers */}
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-arena-cyan" />
                  <h2 className="text-base font-black font-display uppercase tracking-wider text-white">
                    Goalkeepers ({playersByGroup.GOALKEEPER.length})
                  </h2>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {playersByGroup.GOALKEEPER.map((p) => (
                  <SquadPlayerCard key={p.id} player={p} />
                ))}
              </div>
            </section>

            {/* 2. Defenders */}
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-arena-cyan" />
                  <h2 className="text-base font-black font-display uppercase tracking-wider text-white">
                    Defenders ({playersByGroup.DEFENDER.length})
                  </h2>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {playersByGroup.DEFENDER.map((p) => (
                  <SquadPlayerCard key={p.id} player={p} />
                ))}
              </div>
            </section>

            {/* 3. Midfielders */}
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-arena-cyan" />
                  <h2 className="text-base font-black font-display uppercase tracking-wider text-white">
                    Midfielders ({playersByGroup.MIDFIELDER.length})
                  </h2>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {playersByGroup.MIDFIELDER.map((p) => (
                  <SquadPlayerCard key={p.id} player={p} />
                ))}
              </div>
            </section>

            {/* 4. Attackers */}
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-arena-cardBorder pb-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-arena-cyan" />
                  <h2 className="text-base font-black font-display uppercase tracking-wider text-white">
                    Attackers ({playersByGroup.ATTACKER.length})
                  </h2>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {playersByGroup.ATTACKER.map((p) => (
                  <SquadPlayerCard key={p.id} player={p} />
                ))}
              </div>
            </section>
          </div>
        ) : (
          /* Filtered Roster Grid */
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {filteredPlayers.length > 0 ? (
              filteredPlayers.map((p) => <SquadPlayerCard key={p.id} player={p} />)
            ) : (
              <div className="col-span-full py-16 text-center text-xs text-arena-muted">
                No players match your search criteria.
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function SquadPlayerCard({ player }: { player: SquadPlayerItem }) {
  return (
    <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 hover:border-arena-cyan/50 transition-all flex flex-col justify-between space-y-3 group shadow-card-depth">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-arena-dark flex items-center justify-center font-display font-black text-sm text-arena-cyan border border-arena-cardBorder overflow-hidden">
            <PlayerPhoto photoUrl={player.photoUrl} name={player.name} className="w-full h-full object-cover object-top">
              {player.name
                .split(' ')
                .map((n) => n[0])
                .slice(0, 2)
                .join('')}
            </PlayerPhoto>
          </div>
          <div>
            <h3 className="text-xs font-bold text-white group-hover:text-arena-cyan transition-colors">
              {player.name}
            </h3>
            <span className="text-[10px] text-arena-muted block">
              {player.nationality} • {player.age} yrs
            </span>
          </div>
        </div>

        <div className="text-right">
          <span className="text-xs font-black font-display text-arena-cyan block">
            {player.primaryPosition}
          </span>
          <span className="text-[9px] font-mono font-bold text-white/70 bg-arena-dark px-1.5 py-0.5 rounded border border-arena-cardBorder">
            {player.careerStatus || 'Pro'}
          </span>
        </div>
      </div>

      {/* Player Scouting Info */}
      <div className="grid grid-cols-2 gap-1 bg-arena-dark/60 p-2 rounded-xl text-[9px] text-center border border-arena-cardBorder/40">
        <div>
          <span className="text-arena-muted block">Position</span>
          <span className="font-bold text-white">{player.primaryPosition}</span>
        </div>
        <div>
          <span className="text-arena-muted block">Age</span>
          <span className="font-bold text-white">{player.age ? `${player.age} yrs` : '—'}</span>
        </div>
      </div>

      {/* Purchase Fee Footer */}
      <div className="flex items-center justify-between pt-1 border-t border-arena-cardBorder/60 text-[10px]">
        <span className="text-arena-muted">Transfer Price</span>
        <span className="font-black font-display text-arena-green">${player.purchasePrice.toFixed(2)}M</span>
      </div>
    </div>
  );
}
