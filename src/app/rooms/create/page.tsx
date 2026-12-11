'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Trophy,
  Users,
  Shield,
  Coins,
  Clock,
  Repeat,
  AlertCircle,
  Loader2,
  CheckCircle,
  Sliders,
  Globe,
  Lock,
  Zap,
} from 'lucide-react';
import Link from 'next/link';

// A cleared number field stays empty instead of 0, so typing 2 after clearing shows "2", not "02".
type NumberField = number | '';
const numberField = (raw: string): NumberField => (raw === '' ? '' : Number(raw));

export default function CreateRoomPage() {
  const router = useRouter();

  // Basic Info
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');

  // Team & Participation Rules
  const [maxTeams, setMaxTeams] = useState<NumberField>(8);
  const [maxMembersPerTeam, setMaxMembersPerTeam] = useState<NumberField>(1);
  const [initialPurse, setInitialPurse] = useState<NumberField>(100.0);

  // Auction Pool & Round Configuration
  const [playersPerRound, setPlayersPerRound] = useState<NumberField>(7);
  const [squadSize, setSquadSize] = useState<NumberField>(15);
  const [minPlayers, setMinPlayers] = useState(11);
  const [maxPlayers, setMaxPlayers] = useState(18);

  // Live Bidding Timing & Anti-sniping
  const [baseCountdownSeconds, setBaseCountdownSeconds] = useState<NumberField>(30);
  const [bidIncrement, setBidIncrement] = useState<NumberField>(0.5);
  const [antiSnipingSeconds, setAntiSnipingSeconds] = useState<NumberField>(5);
  const [antiSnipingExtensionSeconds, setAntiSnipingExtensionSeconds] = useState(10);
  const [allowUnsoldReturn, setAllowUnsoldReturn] = useState(true);

  // Post-Auction Trading & Tournament
  const [tradingDurationMinutes, setTradingDurationMinutes] = useState<NumberField>(15);
  const [tournamentFormat, setTournamentFormat] = useState('LEAGUE_PLAYOFF');
  const [auctionMode, setAuctionMode] = useState<'RUSH' | 'FINANCIAL_STRATEGY'>('RUSH');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const payload = {
        name,
        description: description || undefined,
        visibility,
        maxTeams: Number(maxTeams),
        maxMembersPerTeam: Number(maxMembersPerTeam),
        initialPurse: Number(initialPurse),
        squadSize: Number(squadSize),
        minPlayers: Number(minPlayers),
        maxPlayers: Number(maxPlayers),
        playersPerRound: Number(playersPerRound),
        baseCountdownSeconds: Number(baseCountdownSeconds),
        bidIncrement: Number(bidIncrement),
        antiSnipingSeconds: Number(antiSnipingSeconds),
        antiSnipingExtensionSeconds: Number(antiSnipingExtensionSeconds),
        allowUnsoldReturn: Boolean(allowUnsoldReturn),
        tradingDurationMinutes: Number(tradingDurationMinutes),
        tournamentFormat,
        auctionMode,
      };

      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to create room');
      }

      router.push(`/rooms/${data.room.code}`);
    } catch (err: any) {
      setError(err.message || 'Error occurred while creating arena');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Page Header */}
      <div className="border-b border-arena-cardBorder/60 pb-6">
        <div className="flex items-center gap-2 mb-1">
          <Trophy className="w-6 h-6 text-arena-cyan" />
          <h1 className="text-2xl sm:text-3xl font-black text-ink font-display uppercase tracking-wide">
            HOST A FOOTBALL AUCTION ARENA
          </h1>
        </div>
        <p className="text-xs sm:text-sm text-arena-muted">
          Configure an IPL-style auction room with custom purses, team structures, timing, and trading rules
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-arena-rose/10 border border-arena-rose/30 flex items-center gap-3 text-arena-rose text-xs font-semibold">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Section 1: Room Identification & Visibility */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 space-y-6 shadow-card-depth">
          <h2 className="text-lg font-black text-ink uppercase font-display flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
            <Globe className="w-5 h-5 text-arena-cyan" />
            <span>1. Arena Identity & Visibility</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Arena Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Champions Premier League 2026"
                className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-arena-cyan"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Description / Rules Summary
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief guidelines or rules for participating managers..."
                className="w-full px-4 py-2 rounded-xl bg-arena-surface border border-arena-cardBorder text-ink text-xs focus:outline-none focus:border-arena-cyan"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Room Visibility
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setVisibility('PUBLIC')}
                  className={`p-3 rounded-xl border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 ${
                    visibility === 'PUBLIC'
                      ? 'bg-arena-cyan text-arena-dark border-arena-cyan shadow-cyan-glow'
                      : 'bg-arena-surface text-arena-muted border-arena-cardBorder hover:text-ink hover:bg-arena-cardBorder'
                  }`}
                >
                  <Globe className="w-4 h-4" />
                  <span>Public</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('PRIVATE')}
                  className={`p-3 rounded-xl border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 ${
                    visibility === 'PRIVATE'
                      ? 'bg-arena-cyan text-arena-dark border-arena-cyan shadow-cyan-glow'
                      : 'bg-arena-surface text-arena-muted border-arena-cardBorder hover:text-ink hover:bg-arena-cardBorder'
                  }`}
                >
                  <Lock className="w-4 h-4" />
                  <span>Private Code</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Participation Mode
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMaxMembersPerTeam(1)}
                  className={`p-3 rounded-xl border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 ${
                    maxMembersPerTeam === 1
                      ? 'bg-arena-green text-arena-dark border-arena-green shadow-green-glow'
                      : 'bg-arena-surface text-arena-muted border-arena-cardBorder hover:text-ink hover:bg-arena-cardBorder'
                  }`}
                >
                  <Shield className="w-4 h-4" />
                  <span>Solo (1/Team)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMaxMembersPerTeam(3)}
                  className={`p-3 rounded-xl border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 ${
                    Number(maxMembersPerTeam) > 1
                      ? 'bg-arena-green text-arena-dark border-arena-green shadow-green-glow'
                      : 'bg-arena-surface text-arena-muted border-arena-cardBorder hover:text-ink hover:bg-arena-cardBorder'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Collaborative</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Section: Auction Economy Mode Selection */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 space-y-4 shadow-card-depth">
          <div className="border-b border-arena-cardBorder/60 pb-3">
            <h2 className="text-lg font-black text-ink uppercase font-display flex items-center gap-2">
              <Zap className="w-5 h-5 text-arena-cyan" />
              <span>Auction Economy Mode</span>
            </h2>
            <p className="text-xs text-arena-muted mt-1">
              Select the financial philosophy and reserve policy for this auction arena. Mode is fixed once the auction starts.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Rush Auction Card */}
            <div
              onClick={() => setAuctionMode('RUSH')}
              className={`cursor-pointer rounded-2xl p-5 border-2 transition-all relative overflow-hidden flex flex-col justify-between ${
                auctionMode === 'RUSH'
                  ? 'bg-arena-surface border-arena-cyan shadow-cyan-glow'
                  : 'bg-arena-surface/60 border-arena-cardBorder hover:border-arena-cyan/50 opacity-80 hover:opacity-100'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-xl bg-arena-cyan/20 border border-arena-cyan/40 flex items-center justify-center text-arena-cyan font-black">
                      ⚡
                    </div>
                    <div>
                      <h3 className="text-base font-black uppercase tracking-wide text-ink">
                        Rush Auction
                      </h3>
                      <span className="text-[10px] font-mono text-arena-cyan font-bold uppercase">
                        Default Selection
                      </span>
                    </div>
                  </div>
                  {auctionMode === 'RUSH' && (
                    <CheckCircle className="w-5 h-5 text-arena-cyan flex-shrink-0" />
                  )}
                </div>

                <p className="text-xs text-arena-muted font-normal mt-2 leading-relaxed">
                  Fast-paced auction with aggressive bidding and relaxed financial reserves.
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-arena-cardBorder/60 flex items-center justify-between text-[11px] font-mono">
                <span className="text-arena-muted">Protected Reserve:</span>
                <span className="font-bold text-arena-cyan">11-Player Minimum</span>
              </div>
            </div>

            {/* Financial Strategy Card */}
            <div
              onClick={() => setAuctionMode('FINANCIAL_STRATEGY')}
              className={`cursor-pointer rounded-2xl p-5 border-2 transition-all relative overflow-hidden flex flex-col justify-between ${
                auctionMode === 'FINANCIAL_STRATEGY'
                  ? 'bg-arena-surface border-arena-gold shadow-gold-glow'
                  : 'bg-arena-surface/60 border-arena-cardBorder hover:border-arena-gold/50 opacity-80 hover:opacity-100'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-xl bg-arena-gold/20 border border-arena-gold/40 flex items-center justify-center text-arena-gold font-black">
                      🛡️
                    </div>
                    <div>
                      <h3 className="text-base font-black uppercase tracking-wide text-ink">
                        Financial Strategy
                      </h3>
                      <span className="text-[10px] font-mono text-arena-gold font-bold uppercase">
                        Squad Safeguard
                      </span>
                    </div>
                  </div>
                  {auctionMode === 'FINANCIAL_STRATEGY' && (
                    <CheckCircle className="w-5 h-5 text-arena-gold flex-shrink-0" />
                  )}
                </div>

                <p className="text-xs text-arena-muted font-normal mt-2 leading-relaxed">
                  Strategic auction that protects your budget and ensures you retain enough money to build a complete squad.
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-arena-cardBorder/60 flex items-center justify-between text-[11px] font-mono">
                <span className="text-arena-muted">Protected Reserve:</span>
                <span className="font-bold text-arena-gold">Full 15-Player Squad</span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Financial & Team Roster Structure */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 space-y-6 shadow-card-depth">
          <h2 className="text-lg font-black text-ink uppercase font-display flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
            <Coins className="w-5 h-5 text-arena-gold" />
            <span>2. Team Purse & Roster Composition</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-5">
            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Max Teams
              </label>
              <input
                type="number"
                min={2}
                max={20}
                value={maxTeams}
                onChange={(e) => setMaxTeams(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">2 to 20 teams</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Max Members/Team
              </label>
              <input
                type="number"
                min={1}
                max={10}
                value={maxMembersPerTeam}
                onChange={(e) => setMaxMembersPerTeam(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">1 for solo, 2+ for joint</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Initial Purse ($M)
              </label>
              <input
                type="number"
                step="5"
                min={10}
                max={500}
                value={initialPurse}
                onChange={(e) => setInitialPurse(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">Default $100.0M</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Target Squad Size
              </label>
              <input
                type="number"
                min={11}
                max={25}
                value={squadSize}
                onChange={(e) => setSquadSize(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">Standard 15 players</span>
            </div>
          </div>
        </div>

        {/* Section 3: Auction Engine & Bidding Rules */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 space-y-6 shadow-card-depth">
          <h2 className="text-lg font-black text-ink uppercase font-display flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
            <Clock className="w-5 h-5 text-arena-rose" />
            <span>3. Auction Rounds & Real-Time Bidding</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-5">
            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Players Per Round
              </label>
              <input
                type="number"
                min={3}
                max={15}
                value={playersPerRound}
                onChange={(e) => setPlayersPerRound(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-cyan font-semibold mt-1 block">Default: 7 players</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Bid Countdown (Sec)
              </label>
              <input
                type="number"
                min={10}
                max={120}
                value={baseCountdownSeconds}
                onChange={(e) => setBaseCountdownSeconds(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">Default 30 seconds</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Bid Increment ($M)
              </label>
              <input
                type="number"
                step="0.1"
                min={0.1}
                max={10}
                value={bidIncrement}
                onChange={(e) => setBidIncrement(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">Min $0.5M</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Anti-Sniping Buffer (Sec)
              </label>
              <input
                type="number"
                min={0}
                max={20}
                value={antiSnipingSeconds}
                onChange={(e) => setAntiSnipingSeconds(numberField(e.target.value))}
                className="w-full px-3 py-2 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">Adds +10s if bid in last 5s</span>
            </div>
          </div>
        </div>

        {/* Section 4: Trading & Tournament Formats */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-8 space-y-6 shadow-card-depth">
          <h2 className="text-lg font-black text-ink uppercase font-display flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
            <Repeat className="w-5 h-5 text-arena-purple" />
            <span>4. Trading Phase & Tournament Simulation</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Post-Auction Trading Window (Minutes)
              </label>
              <input
                type="number"
                min={5}
                max={120}
                value={tradingDurationMinutes}
                onChange={(e) => setTradingDurationMinutes(numberField(e.target.value))}
                className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              />
              <span className="text-[10px] text-arena-muted mt-1 block">
                Duration teams have to negotiate mutual player swaps
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
                Tournament Structure
              </label>
              <select
                value={tournamentFormat}
                onChange={(e) => setTournamentFormat(e.target.value)}
                className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-xs font-bold focus:outline-none focus:border-arena-cyan"
              >
                <option value="LEAGUE_PLAYOFF">League Followed by Semifinals & Final</option>
                <option value="LEAGUE">Single Round-Robin League Only</option>
                <option value="KNOCKOUT">Straight Single-Elimination Knockout</option>
              </select>
            </div>
          </div>
        </div>

        {/* Form Action Controls */}
        <div className="flex items-center justify-end gap-4 pt-4">
          <Link
            href="/dashboard"
            className="px-6 py-3 rounded-full bg-arena-surface border border-arena-cardBorder hover:border-arena-muted text-ink text-xs font-bold uppercase tracking-wider transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={loading || !name.trim()}
            className="px-8 py-3 rounded-full bg-arena-cyan text-arena-dark font-black text-xs uppercase tracking-wider hover:opacity-95 transition-all shadow-cyan-glow flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trophy className="w-4 h-4" />}
            <span>Initialize Arena</span>
          </button>
        </div>
      </form>
    </div>
  );
}
