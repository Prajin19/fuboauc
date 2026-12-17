'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, ChevronRight, Alert, Search } from '@/components/icons';
import { TeamSquadDetails, SquadPlayerItem } from '@/modules/squad/types';
import { useRoomPhase } from '@/components/common/PhaseBanner';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import { Masthead } from '@/components/ui/Masthead';
import { StatStrip } from '@/components/ui/StatStrip';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { SectionTitle } from '@/components/ui/SectionTitle';

export default function SquadDashboardPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params.code as string)?.toUpperCase();

  const [squadData, setSquadData] = useState<TeamSquadDetails | null>(null);
  // Leaves for the dashboard if the room is closed meanwhile; moves to the new phase's screen when it changes.
  useRoomPhase(code, squadData?.roomId, { pagePhases: [], stayIn: 'all' });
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
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 border-4 border-hairline-soft border-t-arena-green rounded-full animate-spin mb-4" />
        <h2 className="font-display text-3xl leading-none tracking-wide text-ink">
          Loading Squad Roster
        </h2>
        <p className="text-xs text-arena-muted mt-2">Aggregating auction acquisitions and tactical metrics...</p>
      </div>
    );
  }

  if (error || !squadData) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-4">
        <div className="max-w-md w-full border-t-4 border-arena-rose bg-arena-surface p-8">
          <Alert className="w-10 h-10 text-arena-rose mb-4" />
          <h2 className="font-display text-3xl leading-none tracking-wide text-ink">Squad Unavailable</h2>
          <p className="text-sm text-arena-muted my-4">{error || 'Could not locate team squad.'}</p>
          <Link
            href={`/rooms/${code}`}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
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
        (p.nationality ?? '').toLowerCase().includes(searchTerm.toLowerCase());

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

  const groups: Array<[string, SquadPlayerItem[]]> = [
    ['Goalkeepers', playersByGroup.GOALKEEPER],
    ['Defenders', playersByGroup.DEFENDER],
    ['Midfielders', playersByGroup.MIDFIELDER],
    ['Attackers', playersByGroup.ATTACKER],
  ];

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Top Header: the club, its money and its shape */}
      <Masthead
        back={{ href: `/rooms/${code}`, label: 'Return to Room Lobby' }}
        kicker={<>#{code} &middot; Squad Headquarters</>}
        title={
          <span className="flex items-center gap-4">
            <TeamCrest name={teamName} size={46} className="hidden sm:block" />
            <span>{teamName}</span>
          </span>
        }
        subtitle="Official Roster, Expenditure Audit, and Player Valuations"
        aside={
          /* Direct Navigation to Pitch Builder */
          <Link
            href={`/rooms/${code}/lineup`}
            className="h-12 px-6 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-2 press group"
          >
            <span>Open Pitch Builder (Final XI)</span>
            <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        }
      >
        {/* Squad Metrics Dashboard Bar */}
        <StatStrip
          dark
          className="mt-7"
          stats={[
            { label: 'Squad Size', value: <>{stats.totalPlayers} <span className="text-base text-white/45">/ {stats.squadCapacity}</span></> },
            { label: 'Available Slots', value: stats.availableSlots },
            { label: 'Total Spent', value: `$${stats.totalExpenditure.toFixed(1)}M` },
            { label: 'Remaining Purse', value: `$${stats.remainingPurse.toFixed(1)}M`, accent: true },
            { label: 'Squad Size', value: `${stats.totalPlayers} Players` },
            {
              label: 'Positional Balance',
              value: (
                <span className="text-xl whitespace-nowrap">
                  {stats.goalkeepersCount}G • {stats.defendersCount}D • {stats.midfieldersCount}M • {stats.attackersCount}A
                </span>
              ),
            },
          ]}
        />
      </Masthead>

      {/* Main Content Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-8 space-y-8">
        {/* Validation Warnings (if any) */}
        {validation && validation.warnings.length > 0 && (
          <div className="px-4 py-3 border-l-4 border-ink bg-arena-surface text-ink text-xs space-y-1">
            <div className="flex items-center gap-1.5 kicker !text-ink">
              <Alert className="w-4 h-4" />
              <span>Squad Composition Advisory:</span>
            </div>
            <ul className="list-disc list-inside space-y-0.5 text-[12px] text-charcoal pl-1">
              {validation.warnings.map((w: string, i: number) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Filters and Search Bar */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 border-y border-hairline-soft py-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-arena-muted absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by player name, position, or nationality..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-10 pl-10 pr-4 bg-arena-surface border border-transparent rounded-full text-ink text-sm focus:outline-none focus:border-ink"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Position Filter Pills */}
            {['ALL', 'GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'ATTACKER'].map((pos) => (
              <button
                key={pos}
                onClick={() => setPositionFilter(pos)}
                className={`h-9 px-3.5 rounded-full font-cond text-xs font-bold uppercase tracking-[0.12em] transition-colors press ${
                  positionFilter === pos
                    ? 'bg-ink text-white'
                    : 'text-arena-muted hover:text-ink hover:bg-arena-surface'
                }`}
              >
                {pos === 'ALL' ? 'All Roles' : pos}
              </button>
            ))}

            {/* Sorting Dropdown */}
            <select
              value={sortBy}
              onChange={(e: any) => setSortBy(e.target.value)}
              aria-label="Sort players"
              className="h-9 px-3 ml-1 bg-canvas border border-hairline rounded-full font-cond text-xs font-bold uppercase tracking-[0.08em] text-ink focus:outline-none focus:border-ink"
            >
              <option value="price_desc">Highest Transfer Fee</option>
              <option value="name_asc">Alphabetical (A-Z)</option>
            </select>
          </div>
        </div>

        {/* Positional Sections View */}
        {positionFilter === 'ALL' && searchTerm === '' ? (
          <div className="space-y-12">
            {groups.map(([title, players], i) => (
              <section key={title}>
                <SectionTitle index={String(i + 1).padStart(2, '0')} title={`${title} (${players.length})`} />
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {players.map((p) => (
                    <SquadPlayerCard key={p.id} player={p} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          /* Filtered Roster Grid */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {filteredPlayers.length > 0 ? (
              filteredPlayers.map((p) => <SquadPlayerCard key={p.id} player={p} />)
            ) : (
              <div className="col-span-full dot-grid py-16 text-center text-sm text-arena-muted">
                No players match your search criteria.
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

/** A player in the squad as a portrait card: photo with the position like a shirt number, then the facts. */
function SquadPlayerCard({ player }: { player: SquadPlayerItem }) {
  return (
    <article className="group flex flex-col bg-arena-surface notch lift">
      <div className="relative aspect-[4/5] bg-pitch-2 overflow-hidden flex items-center justify-center">
        <PlayerPhoto
          photoUrl={player.photoUrl}
          name={player.name}
          className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
        >
          <span className="font-display text-6xl text-white/25">
            {player.name
              .split(' ')
              .map((n) => n[0])
              .slice(0, 2)
              .join('')}
          </span>
        </PlayerPhoto>
        <span className="absolute top-2 left-3 font-display text-4xl leading-none text-white drop-shadow-[0_1px_0_rgba(0,0,0,.45)]">
          {player.primaryPosition}
        </span>
        <span className="absolute bottom-0 left-0 px-2 py-1 bg-ink font-cond text-[11px] font-bold uppercase tracking-[0.14em] text-white">
          {player.careerStatus || 'Pro'}
        </span>
      </div>

      <div className="flex-1 flex flex-col px-3 pt-3 pb-3">
        <h3 className="font-display text-xl leading-[0.95] tracking-wide text-ink group-hover:text-arena-green transition-colors">
          {player.name}
        </h3>
        {(player.nationality || player.age) && (
          <span className="text-[11px] text-arena-muted block mt-1">
            {[player.nationality, player.age ? `${player.age} yrs` : null].filter(Boolean).join(' • ')}
          </span>
        )}
        {/* Player Scouting Info */}
        <dl className="grid grid-cols-2 mt-3 border-t border-hairline-soft pt-2 font-cond text-xs">
          <div>
            <dt className="text-arena-muted uppercase tracking-[0.1em] text-[10px] font-semibold">Best Fit</dt>
            <dd className="font-bold text-ink">{player.primaryPosition}</dd>
          </div>
          <div>
            <dt className="text-arena-muted uppercase tracking-[0.1em] text-[10px] font-semibold">Also plays</dt>
            <dd className="font-bold text-ink">{player.secondaryPosition || '—'}</dd>
          </div>
        </dl>

        {/* Purchase Fee Footer */}
        <div className="mt-auto pt-2 flex items-end justify-between">
          <span className="font-cond text-[11px] font-semibold uppercase tracking-[0.1em] text-arena-muted">Transfer Price</span>
          <span className="font-display text-2xl leading-none text-arena-green">${player.purchasePrice.toFixed(2)}M</span>
        </div>
      </div>
    </article>
  );
}
