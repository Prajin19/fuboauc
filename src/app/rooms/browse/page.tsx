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
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b-2 border-ink pb-5">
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

        <div className="flex items-center gap-2">
          <Link
            href="/rooms/join"
            className="h-10 px-4 rounded-full border border-hairline hover:border-ink text-ink font-cond text-xs font-bold uppercase tracking-[0.12em] flex items-center gap-2 transition-colors press"
          >
            <Lock className="w-3.5 h-3.5 text-arena-muted" />
            <span>Join Private Room</span>
          </Link>
          <Link
            href="/rooms/create"
            className="h-10 px-4 rounded-full bg-arena-green text-white font-cond text-xs font-bold uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors flex items-center gap-2 press"
          >
            <Plus className="w-4 h-4" />
            <span>Host An Arena</span>
          </Link>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {/* Search Input */}
        <form onSubmit={handleSearchSubmit} className="relative w-full md:w-96">
          <Search className="w-4 h-4 text-arena-muted absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search arena name or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-10 pl-10 pr-4 rounded-full bg-arena-surface border border-transparent text-ink text-sm focus:outline-none focus:border-ink transition-colors"
          />
        </form>

        {/* Filter controls */}
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="h-10 bg-canvas border border-hairline rounded-full px-4 font-cond text-xs font-bold uppercase tracking-[0.08em] text-ink focus:outline-none focus:border-ink"
          >
            <option value="">All Statuses</option>
            <option value="WAITING">Open for Registration</option>
            <option value="REGISTRATION_CLOSED">Registration Closed</option>
            <option value="AUCTION_READY">Auction Ready</option>
            <option value="AUCTION_ACTIVE">Auction Live</option>
          </select>

          <label className="flex items-center gap-2 h-10 px-4 rounded-full border border-hairline font-cond text-xs font-bold uppercase tracking-[0.1em] text-ink cursor-pointer select-none has-[:checked]:bg-ink has-[:checked]:text-white has-[:checked]:border-ink transition-colors">
            <input
              type="checkbox"
              checked={onlyAvailable}
              onChange={(e) => setOnlyAvailable(e.target.checked)}
              className="accent-arena-green"
            />
            <span>Open Slots Only</span>
          </label>
        </div>
      </div>

      {/* Rooms Board */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3">
          <Spinner className="w-8 h-8 text-arena-green animate-spin" />
          <span className="kicker">Scanning Arena Frequency...</span>
        </div>
      ) : rooms.length === 0 ? (
        <div className="dot-grid py-20 text-center px-8">
          <h3 className="font-display text-4xl leading-none tracking-wide text-ink">No Arenas Found</h3>
          <p className="text-sm text-arena-muted mt-2 mb-6">
            No public rooms match your search criteria. Create one or try adjusting your filters.
          </p>
          <Link
            href="/rooms/create"
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-arena-green-hover press"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Room</span>
          </Link>
        </div>
      ) : (
        <div>
          {/* Column heads (wide screens) */}
          <div className="hidden lg:grid grid-cols-[minmax(0,1fr)_150px_110px_170px_150px] gap-6 px-4 pb-2 border-b-2 border-ink kicker">
            <span>Arena</span>
            <span>Teams</span>
            <span>Open slots</span>
            <span>Host</span>
            <span className="sr-only">Enter</span>
          </div>
          <ul className="ledger">
            {rooms.map((room) => {
              const pct = room.maxTeams > 0 ? Math.min(100, (room.teamCount / room.maxTeams) * 100) : 0;
              return (
                <li key={room.id}>
                  <Link
                    href={`/rooms/${room.code}`}
                    className="group grid grid-cols-[1fr_auto] lg:grid-cols-[minmax(0,1fr)_150px_110px_170px_150px] items-center gap-x-6 gap-y-3 px-4 py-4 border-l-4 border-transparent hover:border-arena-green hover:bg-arena-surface/60 transition-colors"
                  >
                    <div className="min-w-0 col-span-2 lg:col-span-1">
                      <div className="flex items-center gap-3 mb-1">
                        <span className="font-cond text-xs font-bold tracking-[0.18em] text-arena-green">#{room.code}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-cond text-[11px] font-bold uppercase tracking-[0.12em] ${
                            room.status === 'WAITING'
                              ? 'bg-arena-green text-white'
                              : room.status === 'AUCTION_READY'
                              ? 'bg-ink text-white'
                              : 'border border-hairline-soft text-arena-muted'
                          }`}
                        >
                          {room.status.replace('_', ' ')}
                        </span>
                      </div>
                      <h3 className="font-display text-2xl leading-none tracking-wide text-ink group-hover:text-arena-green transition-colors truncate">
                        {room.name}
                      </h3>
                      <p className="text-xs text-arena-muted line-clamp-1 mt-1">
                        {room.description || 'Live football player bidding arena with custom settings.'}
                      </p>
                    </div>

                    <div>
                      <span className="kicker lg:hidden">Teams</span>
                      <span className="block font-display text-2xl leading-none text-ink">
                        {room.teamCount} / {room.maxTeams}
                      </span>
                      <span className="relative block w-24 h-1 mt-1.5 bg-hairline-soft overflow-hidden">
                        <span className="absolute inset-y-0 left-0 bg-arena-green" style={{ width: `${pct}%` }} />
                      </span>
                    </div>

                    <div>
                      <span className="kicker lg:hidden">Open slots</span>
                      <span
                        className={`block font-display text-2xl leading-none ${
                          room.availableSlots > 0 ? 'text-arena-green' : 'text-arena-rose'
                        }`}
                      >
                        {room.availableSlots} Left
                      </span>
                    </div>

                    <div className="text-xs text-arena-muted">
                      <span className="block">
                        Host: <strong className="text-ink font-semibold">{room.adminUsername}</strong>
                      </span>
                      <span className="block mt-0.5">{room.memberCount} Participants</span>
                    </div>

                    <span className="justify-self-end flex items-center gap-1.5 h-9 px-4 rounded-full bg-ink text-white group-hover:bg-arena-green font-cond text-xs font-bold uppercase tracking-[0.12em] transition-colors whitespace-nowrap">
                      <span>Enter Room Lobby</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
