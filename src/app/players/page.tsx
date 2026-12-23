'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Spinner, Search, Upload, Close } from '@/components/icons';
import { ScrollStrip } from '@/components/common/ScrollStrip';
import PlayerCard from '@/components/player-card/PlayerCard';

export default function PlayersCatalogPage() {
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [players, setPlayers] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [selectedPlayer, setSelectedPlayer] = useState<any | null>(null);

  // Only the latest request may fill the list: an earlier one finishing late is ignored.
  const latestRequest = useRef(0);

  const fetchPlayers = async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.append('search', search.trim());
      if (selectedCategory) params.append('category', selectedCategory);
      if (selectedGroup) params.append('positionGroup', selectedGroup);
      params.append('limit', '100');
      const getPage = async (offset: number) =>
        (await fetch(`/api/players?${params.toString()}&offset=${offset}`)).json();

      // The API returns at most 100 players per request: the first page gives the total, then
      // the remaining pages load together, so every player in the view is shown.
      const first = await getPage(0);
      if (!first.success) return;
      const pageSize: number = first.players?.length || 0;
      const total: number = first.total || 0;
      const offsets: number[] = [];
      for (let offset = pageSize; pageSize > 0 && offset < total; offset += pageSize) offsets.push(offset);
      const rest = await Promise.all(offsets.map(getPage));
      if (request !== latestRequest.current) return;
      setPlayers([...(first.players || []), ...rest.flatMap((page) => (page.success ? page.players || [] : []))]);
      setTotal(total);
    } catch (err) {
      console.error('Error fetching player catalog:', err);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    fetchPlayers();
  }, [selectedCategory, selectedGroup]);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((data) => {
        if (data.success && data.user) setCurrentUser(data.user);
      })
      .catch(() => {});
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchPlayers();
  };

  const categories = [
    { id: '', label: 'All Players' },
    { id: 'LEGEND', label: 'Top tier' },
    { id: 'STAR', label: 'Stars' },
    { id: 'ESTABLISHED', label: 'Established' },
    { id: 'EMERGING', label: 'Value picks' },
  ];

  const positionGroups = [
    { id: '', label: 'All Positions' },
    { id: 'ATTACKER', label: 'Attackers (CF, SS, LWF, RWF)' },
    { id: 'MIDFIELDER', label: 'Midfielders (AMF, CMF, DMF, LMF, RMF)' },
    { id: 'DEFENDER', label: 'Defenders (CB, LB, RB)' },
    { id: 'GOALKEEPER', label: 'Goalkeepers (GK)' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="border-b-2 border-ink pb-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="kicker flex items-center gap-2 mb-3">
            <span className="inline-block w-6 h-[3px] bg-arena-green" />
            Scouting database
          </p>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="font-display text-5xl sm:text-6xl leading-[0.88] tracking-wide text-ink">
              GLOBAL FOOTBALL PLAYER DATABASE
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-arena-muted">
            Explore the full player catalog: positions, careers and catalog prices
          </p>
        </div>

        <div className="flex items-center gap-3">
          {currentUser?.role === 'ADMIN' && (
            <Link
              href="/players/import"
              className="px-3.5 py-2 rounded-full bg-arena-cyan/10 hover:bg-arena-cyan/20 border border-arena-cyan/30 text-arena-cyan text-xs font-bold uppercase tracking-[0.12em] font-cond flex items-center gap-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Players
            </Link>
          )}

          <div className="px-4 py-2 rounded-xl bg-arena-surface border border-arena-cardBorder text-xs text-arena-muted flex items-center gap-2">
            <span>Catalog Size:</span>
            <strong className="text-arena-cyan font-bold text-sm">
              {total} Footballers
            </strong>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 space-y-4 shadow-card-depth">
        <div className="flex flex-col md:flex-row items-center gap-4">
          {/* Search Input */}
          <form onSubmit={handleSearchSubmit} className="relative w-full md:w-96">
            <Search className="w-4 h-4 text-arena-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search player name, nationality, or club..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </form>

          {/* Position Group Dropdown */}
          <select
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
            className="w-full md:w-56 bg-arena-surface border border-arena-cardBorder rounded-full px-3 py-2.5 text-xs text-ink focus:outline-none focus:border-arena-cyan"
          >
            {positionGroups.map((pg) => (
              <option key={pg.id} value={pg.id}>
                {pg.label}
              </option>
            ))}
          </select>
        </div>

        {/* Category Filter Pills */}
        <ScrollStrip label="Player categories" innerClassName="gap-2 py-1">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-[0.12em] font-cond whitespace-nowrap transition-all ${
                selectedCategory === cat.id
                  ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                  : 'bg-arena-surface text-arena-muted hover:text-ink border border-arena-cardBorder/60'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </ScrollStrip>
      </div>

      {/* Players Card Grid */}
      {loading ? (
        <div className="py-24 flex flex-col items-center justify-center space-y-3">
          <Spinner className="w-8 h-8 text-arena-cyan animate-spin" />
          <span className="text-xs text-arena-muted uppercase tracking-[0.12em] font-cond font-semibold">
            Querying Football Scout Archives...
          </span>
        </div>
      ) : players.length === 0 ? (
        <div className="py-20 bg-arena-card border border-arena-cardBorder rounded-2xl text-center p-8">
          <h3 className="text-base font-bold text-ink uppercase">No Players Found</h3>
          <p className="text-xs text-arena-muted mt-1">
            Try adjusting your search or the category filters.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,15rem)] gap-4 justify-center">
          {players.map((p) => (
            <PlayerCard
              key={p.id}
              player={p}
              size="md"
              onClick={() => setSelectedPlayer(p)}
            />
          ))}
        </div>
      )}

      {/* Player Detail Modal */}
      {selectedPlayer && (
        <div className="fixed inset-0 z-50 bg-ink/80 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-canvas max-w-2xl w-full relative max-h-[90vh] overflow-y-auto animate-rise">
            <button
              onClick={() => setSelectedPlayer(null)}
              className="absolute top-3 right-3 z-10 w-9 h-9 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors"
              aria-label="Close"
            >
              <Close className="w-5 h-5" />
            </button>

            <div className="band band-pitch pitch-marks flex flex-col sm:flex-row items-center sm:items-end gap-6 p-6 sm:p-8">
              <PlayerCard player={selectedPlayer} size="sm" showPrice={false} />

              <div className="relative space-y-3 text-center sm:text-left flex-1 min-w-0">
                <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full font-cond text-xs font-bold uppercase tracking-[0.12em] bg-white text-ink">
                    {selectedPlayer.primaryPosition}
                  </span>
                  <span className="text-xs text-white/60">
                    {selectedPlayer.nationality} &bull; Age {selectedPlayer.age}
                  </span>
                </div>

                <h2 className="font-display text-5xl leading-[0.88] tracking-wide break-words">
                  {selectedPlayer.name}
                </h2>

                <p className="text-sm text-white/70 leading-relaxed">
                  {selectedPlayer.bio}
                </p>

                <div className="pt-2 flex items-end justify-center sm:justify-start gap-5">
                  <div>
                    <span className="kicker block">Estimated Base</span>
                    <span className="font-display text-3xl leading-none text-signal">
                      ${selectedPlayer.basePrice.toFixed(1)}M
                    </span>
                  </div>
                  <div className="border-l border-white/20 pl-5">
                    <span className="kicker block">Active Years</span>
                    <span className="font-cond text-lg font-semibold uppercase leading-none">
                      {selectedPlayer.activeYears || 'Present'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Clubs History */}
            {selectedPlayer.previousClubs && (
              <div className="p-6 sm:p-8">
                <span className="kicker block mb-3">
                  Notable Clubs & Teams
                </span>
                <div className="flex flex-wrap gap-2">
                  {(Array.isArray(selectedPlayer.previousClubs)
                    ? selectedPlayer.previousClubs
                    : []
                  ).map((c: string, idx: number) => (
                    <span
                      key={idx}
                      className="px-3 py-1 rounded-full border border-hairline font-cond text-sm font-semibold uppercase tracking-[0.04em] text-ink"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
