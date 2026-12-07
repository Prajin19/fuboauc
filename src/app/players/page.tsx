'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Trophy,
  Search,
  Filter,
  Users,
  Shield,
  Loader2,
  SlidersHorizontal,
  ArrowUpDown,
  Upload,
} from 'lucide-react';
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

  const fetchPlayers = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.append('search', search.trim());
      if (selectedCategory) params.append('category', selectedCategory);
      if (selectedGroup) params.append('positionGroup', selectedGroup);
      params.append('limit', '100');

      const res = await fetch(`/api/players?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setPlayers(data.players || []);
        setTotal(data.total || 0);
      }
    } catch (err) {
      console.error('Error fetching player catalog:', err);
    } finally {
      setLoading(false);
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
    { id: 'LEGEND', label: 'Legends (Pelé, Zidane, Cruyff)' },
    { id: 'STAR', label: 'Modern Stars (Messi, CR7, Modrić)' },
    { id: 'ESTABLISHED', label: 'World-Class (Mbappé, Haaland, Rodri)' },
    { id: 'EMERGING', label: 'Emerging Talents (Yamal, Mainoo, Endrick)' },
    { id: 'AVERAGE', label: 'Squad Pros (Adams, Longstaff, Dawson)' },
    { id: 'LOWER', label: 'Cult & Lower-Rated (Ali Dia, Bebé, Bendtner)' },
  ];

  const positionGroups = [
    { id: '', label: 'All Positions' },
    { id: 'ATTACKER', label: 'Attackers (ST, LW, RW)' },
    { id: 'MIDFIELDER', label: 'Midfielders (CAM, CM, CDM)' },
    { id: 'DEFENDER', label: 'Defenders (CB, LB, RB)' },
    { id: 'GOALKEEPER', label: 'Goalkeepers (GK)' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="border-b border-arena-cardBorder/60 pb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Trophy className="w-6 h-6 text-arena-gold" />
            <h1 className="text-2xl sm:text-3xl font-black text-white font-display uppercase tracking-wide">
              GLOBAL FOOTBALL PLAYER DATABASE
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-arena-muted">
            Explore 220+ curated football players spanning football legends, current world-class stars, emerging gems, and lower-tier pros
          </p>
        </div>

        <div className="flex items-center gap-3">
          {currentUser?.role === 'ADMIN' && (
            <Link
              href="/players/import"
              className="px-3.5 py-2 rounded-xl bg-arena-cyan/10 hover:bg-arena-cyan/20 border border-arena-cyan/30 text-arena-cyan text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Players
            </Link>
          )}

          <div className="px-4 py-2 rounded-xl bg-arena-surface border border-arena-cardBorder text-xs text-arena-muted flex items-center gap-2">
            <span>Catalog Size:</span>
            <strong className="text-arena-cyan font-bold font-display text-sm">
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
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-arena-surface border border-arena-cardBorder text-white text-xs focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </form>

          {/* Position Group Dropdown */}
          <select
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
            className="w-full md:w-56 bg-arena-surface border border-arena-cardBorder rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-arena-cyan"
          >
            {positionGroups.map((pg) => (
              <option key={pg.id} value={pg.id}>
                {pg.label}
              </option>
            ))}
          </select>
        </div>

        {/* Category Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider whitespace-nowrap transition-all ${
                selectedCategory === cat.id
                  ? 'bg-arena-cyan text-arena-dark shadow-cyan-glow'
                  : 'bg-arena-surface text-arena-muted hover:text-white border border-arena-cardBorder/60'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Players Card Grid */}
      {loading ? (
        <div className="py-24 flex flex-col items-center justify-center space-y-3">
          <Loader2 className="w-8 h-8 text-arena-cyan animate-spin" />
          <span className="text-xs text-arena-muted uppercase tracking-wider font-semibold">
            Querying Football Scout Archives...
          </span>
        </div>
      ) : players.length === 0 ? (
        <div className="py-20 bg-arena-card border border-arena-cardBorder rounded-2xl text-center p-8">
          <Users className="w-12 h-12 text-arena-muted mx-auto mb-3" />
          <h3 className="text-base font-bold text-white font-display uppercase">No Players Found</h3>
          <p className="text-xs text-arena-muted mt-1">
            Try adjusting your search criteria, category filters, or lowering the minimum rating.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 justify-items-center">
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
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl max-w-2xl w-full p-6 sm:p-8 shadow-card-depth space-y-6 relative max-h-[90vh] overflow-y-auto">
            <button
              onClick={() => setSelectedPlayer(null)}
              className="absolute top-4 right-4 text-arena-muted hover:text-white text-lg p-2"
            >
              ✕
            </button>

            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6 border-b border-arena-cardBorder/60 pb-6">
              <PlayerCard player={selectedPlayer} size="sm" showPrice={false} />

              <div className="space-y-3 text-center sm:text-left flex-1">
                <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-arena-surface border border-arena-cardBorder text-arena-cyan">
                    {selectedPlayer.primaryPosition}
                  </span>
                  <span className="text-xs text-arena-muted">
                    {selectedPlayer.nationality} &bull; Age {selectedPlayer.age}
                  </span>
                </div>

                <h2 className="text-2xl font-black text-white font-display uppercase tracking-wide">
                  {selectedPlayer.name}
                </h2>

                <p className="text-xs text-arena-muted leading-relaxed">
                  {selectedPlayer.bio}
                </p>

                <div className="pt-2 flex items-center justify-center sm:justify-start gap-4">
                  <div>
                    <span className="text-[10px] text-arena-muted uppercase block">Estimated Base</span>
                    <span className="text-lg font-black text-arena-green font-display">
                      ${selectedPlayer.basePrice.toFixed(1)}M
                    </span>
                  </div>
                  <div className="border-l border-arena-cardBorder pl-4">
                    <span className="text-[10px] text-arena-muted uppercase block">Active Years</span>
                    <span className="text-xs font-bold text-white">
                      {selectedPlayer.activeYears || 'Present'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Clubs History */}
            {selectedPlayer.previousClubs && (
              <div>
                <span className="text-[10px] uppercase font-bold text-arena-muted block mb-2">
                  Notable Clubs & Teams
                </span>
                <div className="flex flex-wrap gap-2">
                  {(Array.isArray(selectedPlayer.previousClubs)
                    ? selectedPlayer.previousClubs
                    : []
                  ).map((c: string, idx: number) => (
                    <span
                      key={idx}
                      className="px-3 py-1 rounded-lg bg-arena-surface border border-arena-cardBorder text-xs text-white"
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
