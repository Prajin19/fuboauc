'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Spinner, Lock, Plus, Search } from '@/components/icons';

export default function BrowseRoomsPage() {
  const [rooms, setRooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const fetchRooms = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.append('search', search.trim());
      if (statusFilter) params.append('status', statusFilter);
      if (onlyAvailable) params.append('onlyAvailable', 'true');

      const res = await fetch(`/api/rooms?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setRooms(data.rooms || []);
      }
    } catch (err) {
      console.error('Error fetching rooms:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRooms();
  }, [statusFilter, onlyAvailable]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchRooms();
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Directory Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b-2 border-ink pb-5">
        <div>
          <p className="kicker flex items-center gap-2 mb-3">
            <span className="inline-block w-6 h-[3px] bg-arena-green" />
            Public rooms
          </p>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="font-display text-5xl sm:text-6xl leading-[0.88] tracking-wide text-ink">
              PUBLIC AUCTION DIRECTORY
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-arena-muted">
            Discover live and upcoming football auction arenas open for registration
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/rooms/join"
            className="px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder hover:border-arena-cyan text-ink text-xs font-bold uppercase tracking-[0.12em] font-cond flex items-center gap-2 transition-colors"
          >
            <Lock className="w-3.5 h-3.5 text-arena-muted" />
            <span>Join Private Room</span>
          </Link>
          <Link
            href="/rooms/create"
            className="px-4 py-2.5 rounded-full bg-arena-cyan text-arena-dark font-black text-xs uppercase tracking-[0.12em] font-cond hover:opacity-80 transition-all shadow-cyan-glow flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>Host An Arena</span>
          </Link>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row items-center justify-between gap-4">
        {/* Search Input */}
        <form onSubmit={handleSearchSubmit} className="relative w-full md:w-96">
          <Search className="w-4 h-4 text-arena-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search arena name or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs focus:outline-none focus:border-arena-cyan transition-colors"
          />
        </form>

        {/* Filter controls */}
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-arena-surface border border-arena-cardBorder rounded-full px-3 py-2 text-xs text-ink focus:outline-none focus:border-arena-cyan"
            >
              <option value="">All Statuses</option>
              <option value="WAITING">Open for Registration</option>
              <option value="REGISTRATION_CLOSED">Registration Closed</option>
              <option value="AUCTION_READY">Auction Ready</option>
              <option value="AUCTION_ACTIVE">Auction Live</option>
            </select>
          </div>

          <label className="flex items-center gap-2 text-xs text-arena-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyAvailable}
              onChange={(e) => setOnlyAvailable(e.target.checked)}
              className="rounded bg-arena-surface border-arena-cardBorder text-arena-cyan focus:ring-0"
            />
            <span>Open Slots Only</span>
          </label>
        </div>
      </div>

      {/* Rooms Grid */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center space-y-3">
          <Spinner className="w-8 h-8 text-arena-cyan animate-spin" />
          <span className="text-xs text-arena-muted uppercase tracking-[0.12em] font-cond font-semibold">
            Scanning Arena Frequency...
          </span>
        </div>
      ) : rooms.length === 0 ? (
        <div className="py-20 bg-arena-card border border-arena-cardBorder rounded-2xl text-center p-8">
          <h3 className="text-base font-bold text-ink uppercase">No Arenas Found</h3>
          <p className="text-xs text-arena-muted mt-1 mb-6">
            No public rooms match your search criteria. Create one or try adjusting your filters.
          </p>
          <Link
            href="/rooms/create"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-arena-green text-arena-dark font-black text-xs uppercase"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Room</span>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {rooms.map((room) => (
            <div
              key={room.id}
              className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 hover:border-arena-cyan/50 transition-all flex flex-col justify-between group shadow-card-depth"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <span className="font-cond text-xs font-bold text-arena-cyan">
                      #{room.code}
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-[0.12em] font-cond border ${
                      room.status === 'WAITING'
                        ? 'bg-arena-green/10 border-arena-green/30 text-arena-green'
                        : room.status === 'AUCTION_READY'
                        ? 'bg-arena-gold/10 border-arena-gold/30 text-arena-gold'
                        : 'bg-arena-surface border-arena-cardBorder text-arena-muted'
                    }`}
                  >
                    {room.status.replace('_', ' ')}
                  </span>
                </div>

                <h3 className="text-xl font-bold text-ink font-display group-hover:text-arena-cyan transition-colors mb-1.5">
                  {room.name}
                </h3>
                <p className="text-xs text-arena-muted line-clamp-2 mb-6">
                  {room.description || 'Live football player bidding arena with custom settings.'}
                </p>
              </div>

              <div className="border-t border-arena-cardBorder/60 pt-4 mt-auto space-y-4">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-arena-surface/60 rounded-lg p-2 text-center border border-arena-cardBorder/40">
                    <span className="text-[10px] text-arena-muted block uppercase">Teams</span>
                    <span className="font-black text-ink text-sm">
                      {room.teamCount} / {room.maxTeams}
                    </span>
                  </div>
                  <div className="bg-arena-surface/60 rounded-lg p-2 text-center border border-arena-cardBorder/40">
                    <span className="text-[10px] text-arena-muted block uppercase">Open Slots</span>
                    <span
                      className={`font-black text-sm ${
                        room.availableSlots > 0 ? 'text-arena-green' : 'text-arena-rose'
                      }`}
                    >
                      {room.availableSlots} Left
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-arena-muted">
                  <span>Host: <strong className="text-ink">{room.adminUsername}</strong></span>
                  <span>{room.memberCount} Participants</span>
                </div>

                <Link
                  href={`/rooms/${room.code}`}
                  className="w-full py-2.5 rounded-xl bg-arena-surface border border-arena-cardBorder hover:border-arena-cyan hover:bg-arena-hover text-ink text-xs font-bold uppercase tracking-[0.12em] font-cond flex items-center justify-center gap-2 transition-all"
                >
                  <span>Enter Room Lobby</span>
                  <ArrowRight className="w-3.5 h-3.5 text-arena-cyan" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
