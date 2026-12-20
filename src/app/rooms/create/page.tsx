'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Alert, Spinner } from '@/components/icons';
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
  // CATALOG: each player opens at their catalog (system) price; FLAT: every player opens at $0.50M
  const [startingPriceMode, setStartingPriceMode] = useState<'CATALOG' | 'FLAT'>('CATALOG');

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
        startingPriceMode,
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
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Page Header */}
      <div className="border-b-2 border-ink pb-5">
        <p className="kicker flex items-center gap-2 mb-3">
          <span className="inline-block w-6 h-[3px] bg-arena-green" />
          New room
        </p>
        <div className="flex items-center gap-2 mb-1">
          <h1 className="font-display text-5xl sm:text-6xl leading-[0.88] tracking-wide text-ink">
            HOST A FOOTBALL AUCTION ARENA
          </h1>
        </div>
        <p className="text-xs sm:text-sm text-arena-muted">
          Configure an IPL-style auction room with custom purses, team structures, timing, and trading rules
        </p>
      </div>

      {error && (
        <div className="p-4 border-l-4 border-arena-rose bg-arena-rose/5 flex items-center gap-3 text-arena-rose text-xs font-semibold">
          <Alert className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid lg:grid-cols-[minmax(0,1fr)_320px] gap-10 items-start">
        <div className="space-y-12 min-w-0">
        {/* Section 1: Room Identification & Visibility */}
        <section className="space-y-6">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">01</span>
            <span>Arena Identity & Visibility</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="md:col-span-2">
              <label className="kicker block mb-2">
                Arena Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Champions Premier League 2026"
                className="w-full bg-transparent border-0 border-b-2 border-hairline px-0 py-2 font-display text-4xl leading-none tracking-wide text-ink placeholder:text-hairline focus:outline-none focus:border-arena-green transition-colors"
              />
            </div>

            <div className="md:col-span-2">
              <label className="kicker block mb-2">
                Description / Rules Summary
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief guidelines or rules for participating managers..."
                className="w-full px-4 py-3 bg-arena-surface border-0 border-l-4 border-hairline text-ink text-sm focus:outline-none focus:border-arena-green transition-colors"
              />
            </div>

            <div>
              <label className="kicker block mb-2">
                Room Visibility
              </label>
              <div className="grid grid-cols-2 gap-1 p-1 border-2 border-ink rounded-full">
                <button
                  type="button"
                  onClick={() => setVisibility('PUBLIC')}
                  className={`h-10 rounded-full text-sm font-bold uppercase tracking-[0.12em] font-cond flex items-center justify-center gap-2 transition-colors press ${
                    visibility === 'PUBLIC'
                      ? 'bg-ink text-white'
                      : 'text-arena-muted hover:text-ink'
                  }`}
                >
                  <span>Public</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('PRIVATE')}
                  className={`h-10 rounded-full text-sm font-bold uppercase tracking-[0.12em] font-cond flex items-center justify-center gap-2 transition-colors press ${
                    visibility === 'PRIVATE'
                      ? 'bg-ink text-white'
                      : 'text-arena-muted hover:text-ink'
                  }`}
                >
                  <span>Private Code</span>
                </button>
              </div>
            </div>

            <div>
              <label className="kicker block mb-2">
                Participation Mode
              </label>
              <div className="grid grid-cols-2 gap-1 p-1 border-2 border-ink rounded-full">
                <button
                  type="button"
                  onClick={() => setMaxMembersPerTeam(1)}
                  className={`h-10 rounded-full text-sm font-bold uppercase tracking-[0.12em] font-cond flex items-center justify-center gap-2 transition-colors press ${
                    maxMembersPerTeam === 1
                      ? 'bg-arena-green text-white'
                      : 'text-arena-muted hover:text-ink'
                  }`}
                >
                  <span>Solo (1/Team)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMaxMembersPerTeam(3)}
                  className={`h-10 rounded-full text-sm font-bold uppercase tracking-[0.12em] font-cond flex items-center justify-center gap-2 transition-colors press ${
                    Number(maxMembersPerTeam) > 1
                      ? 'bg-arena-green text-white'
                      : 'text-arena-muted hover:text-ink'
                  }`}
                >
                  <span>Collaborative</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section: Auction Economy Mode Selection */}
        <section className="space-y-5">
          <div className="border-b-2 border-ink pb-2">
            <h2 className="flex items-baseline gap-3 font-display text-3xl leading-none tracking-wide text-ink">
              <span className="text-arena-green">02</span>
              <span>Auction Economy Mode</span>
            </h2>
            <p className="text-sm text-arena-muted mt-1.5">
              Select the financial philosophy, reserve policy and starting prices for this auction arena. All three are fixed once the auction starts.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Rush Auction Card */}
            <div
              onClick={() => setAuctionMode('RUSH')}
              className={`cursor-pointer p-5 border-2 border-l-8 transition-colors relative overflow-hidden flex flex-col justify-between press ${
                auctionMode === 'RUSH'
                  ? 'bg-mint border-arena-green'
                  : 'border-hairline-soft hover:border-ink'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div>
                      <h3 className="font-display text-3xl leading-none tracking-wide text-ink">
                        Rush Auction
                      </h3>
                      <span className="kicker !text-arena-green">
                        Default Selection
                      </span>
                    </div>
                  </div>
                  {auctionMode === 'RUSH' && (
                    <Check className="w-6 h-6 text-arena-green flex-shrink-0" />
                  )}
                </div>

                <p className="text-sm text-charcoal mt-2 leading-relaxed">
                  Fast-paced auction with aggressive bidding and relaxed financial reserves.
                </p>
              </div>

              <div className="mt-5 pt-3 border-t border-hairline flex items-center justify-between gap-3 text-xs font-cond uppercase tracking-[0.1em]">
                <span className="text-arena-muted">Protected Reserve:</span>
                <span className="font-bold text-ink">11-Player Minimum</span>
              </div>
            </div>

            {/* Financial Strategy Card */}
            <div
              onClick={() => setAuctionMode('FINANCIAL_STRATEGY')}
              className={`cursor-pointer p-5 border-2 border-l-8 transition-colors relative overflow-hidden flex flex-col justify-between press ${
                auctionMode === 'FINANCIAL_STRATEGY'
                  ? 'bg-mint border-arena-green'
                  : 'border-hairline-soft hover:border-ink'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div>
                      <h3 className="font-display text-3xl leading-none tracking-wide text-ink">
                        Financial Strategy
                      </h3>
                      <span className="kicker">
                        Squad Safeguard
                      </span>
                    </div>
                  </div>
                  {auctionMode === 'FINANCIAL_STRATEGY' && (
                    <Check className="w-6 h-6 text-arena-green flex-shrink-0" />
                  )}
                </div>

                <p className="text-sm text-charcoal mt-2 leading-relaxed">
                  Strategic auction that protects your budget and ensures you retain enough money to build a complete squad.
                </p>
              </div>

              <div className="mt-5 pt-3 border-t border-hairline flex items-center justify-between gap-3 text-xs font-cond uppercase tracking-[0.1em]">
                <span className="text-arena-muted">Protected Reserve:</span>
                <span className="font-bold text-ink">Full 15-Player Squad</span>
              </div>
            </div>
          </div>

          {/* Opening price of every player's first lot */}
          <div>
            <label className="kicker block mb-2">
              Player Starting Price
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 border-2 border-ink rounded-full md:max-w-md">
              {([
                ['CATALOG', 'System Price'],
                ['FLAT', 'Flat $0.50M'],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStartingPriceMode(value)}
                  aria-pressed={startingPriceMode === value}
                  className={`h-10 rounded-full text-sm font-bold uppercase tracking-[0.12em] font-cond flex items-center justify-center gap-2 transition-colors press ${
                    startingPriceMode === value
                      ? 'bg-ink text-white'
                      : 'text-arena-muted hover:text-ink'
                  }`}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-arena-muted mt-2">
              {startingPriceMode === 'CATALOG'
                ? 'Each player opens at their own catalog price, set by their tier.'
                : 'Every player opens at $0.50M, so the bidding alone sets the price.'}
            </p>
          </div>
        </section>

        {/* Section 2: Financial & Team Roster Structure */}
        <section className="space-y-6">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">03</span>
            <span>Team Purse & Roster Composition</span>
          </h2>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-hairline-soft border border-hairline-soft [&>div]:bg-canvas [&>div]:p-4 [&>div]:min-w-0 [&>div:focus-within]:bg-mint [&>div]:transition-colors md:[&_label]:min-h-[2.6em] md:[&_label]:flex md:[&_label]:items-end">
            <div>
              <label className="kicker block mb-2">
                Max Teams
              </label>
              <input
                type="number"
                min={2}
                max={20}
                value={maxTeams}
                onChange={(e) => setMaxTeams(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">2 to 20 teams</span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Max Members/Team
              </label>
              <input
                type="number"
                min={1}
                max={10}
                value={maxMembersPerTeam}
                onChange={(e) => setMaxMembersPerTeam(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">1 for solo, 2+ for joint</span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Initial Purse ($M)
              </label>
              <input
                type="number"
                step="5"
                min={10}
                max={500}
                value={initialPurse}
                onChange={(e) => setInitialPurse(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">Default $100.0M</span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Target Squad Size
              </label>
              <input
                type="number"
                min={11}
                max={25}
                value={squadSize}
                onChange={(e) => setSquadSize(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">Standard 15 players</span>
            </div>
          </div>
        </section>

        {/* Section 3: Auction Engine & Bidding Rules */}
        <section className="space-y-6">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">04</span>
            <span>Auction Rounds & Real-Time Bidding</span>
          </h2>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-hairline-soft border border-hairline-soft [&>div]:bg-canvas [&>div]:p-4 [&>div]:min-w-0 [&>div:focus-within]:bg-mint [&>div]:transition-colors md:[&_label]:min-h-[2.6em] md:[&_label]:flex md:[&_label]:items-end">
            <div>
              <label className="kicker block mb-2">
                Players Per Round
              </label>
              <input
                type="number"
                min={3}
                max={15}
                value={playersPerRound}
                onChange={(e) => setPlayersPerRound(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-green font-semibold mt-2 block">Default: 7 players</span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Bid Countdown (Sec)
              </label>
              <input
                type="number"
                min={10}
                max={120}
                value={baseCountdownSeconds}
                onChange={(e) => setBaseCountdownSeconds(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">Default 30 seconds</span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Bid Increment ($M)
              </label>
              <input
                type="number"
                step="0.1"
                min={0.1}
                max={10}
                value={bidIncrement}
                onChange={(e) => setBidIncrement(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">Min $0.5M</span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Anti-Sniping Buffer (Sec)
              </label>
              <input
                type="number"
                min={0}
                max={20}
                value={antiSnipingSeconds}
                onChange={(e) => setAntiSnipingSeconds(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">Adds +10s if bid in last 5s</span>
            </div>
          </div>
        </section>

        {/* Section 4: Trading & Tournament Formats */}
        <section className="space-y-6">
          <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
            <span className="text-arena-green">05</span>
            <span>Trading Phase & Tournament Simulation</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-hairline-soft border border-hairline-soft [&>div]:bg-canvas [&>div]:p-4 [&>div]:min-w-0 [&>div:focus-within]:bg-mint [&>div]:transition-colors">
            <div>
              <label className="kicker block mb-2">
                Post-Auction Trading Window (Minutes)
              </label>
              <input
                type="number"
                min={5}
                max={120}
                value={tradingDurationMinutes}
                onChange={(e) => setTradingDurationMinutes(numberField(e.target.value))}
                className="w-full bg-transparent border-0 border-b-2 border-ink px-0 py-1 font-display text-4xl leading-none text-ink focus:outline-none focus:border-arena-green"
              />
              <span className="text-xs text-arena-muted mt-2 block">
                Duration teams have to negotiate mutual player swaps
              </span>
            </div>

            <div>
              <label className="kicker block mb-2">
                Tournament Structure
              </label>
              <select
                value={tournamentFormat}
                onChange={(e) => setTournamentFormat(e.target.value)}
                className="w-full h-[46px] bg-transparent border-0 border-b-2 border-ink px-0 font-cond text-lg font-bold uppercase tracking-[0.04em] text-ink focus:outline-none focus:border-arena-green"
              >
                <option value="LEAGUE_PLAYOFF">League Followed by Semifinals & Final</option>
                <option value="LEAGUE">Single Round-Robin League Only</option>
                <option value="KNOCKOUT">Straight Single-Elimination Knockout</option>
              </select>
            </div>
          </div>
        </section>

        </div>

        {/* Match sheet: a live read-out of the settings, with the form actions */}
        <aside className="lg:sticky lg:top-20 band">
          <div className="relative p-6">
            <p className="kicker mb-2">Match sheet</p>
            <p className="font-display text-4xl leading-[0.9] tracking-wide break-words">
              {name.trim() || 'Untitled Arena'}
            </p>
            <dl className="ledger-dark mt-5 text-sm">
              {[
                ['Visibility', visibility === 'PUBLIC' ? 'Public' : 'Private Code'],
                ['Mode', auctionMode === 'RUSH' ? 'Rush Auction' : 'Financial Strategy'],
                ['Start price', startingPriceMode === 'CATALOG' ? 'System price' : 'Flat $0.50M'],
                ['Teams', `${maxTeams || '–'} × ${maxMembersPerTeam || '–'} mgr`],
                ['Purse', `$${initialPurse || '–'}M`],
                ['Squad', `${squadSize || '–'} players`],
                ['Per round', `${playersPerRound || '–'} players`],
                ['Clock', `${baseCountdownSeconds || '–'}s · +$${bidIncrement || '–'}M`],
                ['Anti-snipe', `${antiSnipingSeconds === '' ? '–' : antiSnipingSeconds}s`],
                ['Trading', `${tradingDurationMinutes || '–'} min`],
                ['Format', tournamentFormat === 'LEAGUE' ? 'League' : tournamentFormat === 'KNOCKOUT' ? 'Knockout' : 'League + Playoffs'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="kicker">{label}</dt>
                  <dd className="font-cond font-semibold uppercase tracking-[0.06em] text-right">{value}</dd>
                </div>
              ))}
            </dl>

            {/* Form Action Controls */}
            <div className="mt-6 grid gap-2">
              <button
                type="submit"
                disabled={loading || !name.trim()}
                className="h-12 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.14em] hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-2 disabled:opacity-40 press"
              >
                {loading && <Spinner className="w-4 h-4 animate-spin" />}
                <span>Initialize Arena</span>
              </button>
              <Link
                href="/dashboard"
                className="h-10 rounded-full border border-white/20 hover:border-white text-white/80 hover:text-white font-cond font-bold text-xs uppercase tracking-[0.14em] flex items-center justify-center transition-colors"
              >
                Cancel
              </Link>
            </div>
          </div>
        </aside>
      </form>
    </div>
  );
}
