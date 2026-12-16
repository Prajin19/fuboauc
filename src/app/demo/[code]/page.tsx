'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { getClientSocket } from '@/lib/socket-client';
import { Alert, Check, ChevronDown, Gavel, Retry, Skip, Spinner, Trophy } from '@/components/icons';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import { TeamCrest } from '@/components/ui/TeamCrest';
import type { AuctionSnapshot } from '@/modules/auction/types';
import type { AuctionVoteStatus } from '@/server/socket/auction-votes';
import type { DemoFeedEntry } from '@/server/socket/demo-driver';
import type { DemoResultTeam, DemoTeamInfo } from '@/modules/demo/demo.service';
import { OPENING_WINDOW_MS } from '@/modules/demo/ai-personalities';

interface DemoView {
  room: { id: string; code: string; status: string; finished: boolean };
  teams: DemoTeamInfo[];
  feed: DemoFeedEntry[];
  results: DemoResultTeam[] | null;
}

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '–' : `$${Number.isInteger(n) ? n : n.toFixed(1)}M`;

/** The raise placeBid requires at this price (Rush rules, as the engine works it out). */
function rushIncrement(price: number, mode: string | null | undefined, legacy: number) {
  if (mode === 'RUSH') return price < 5 ? 0.5 : price <= 15 ? 1 : 2;
  if (mode === 'FINANCIAL_STRATEGY') return price < 5 ? 0.5 : price <= 15 ? 1 : 1.5;
  return legacy || 0.5;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

const AUTO_PASS_KEY = 'demo:autoPass';

const playersLabel = (n: number) => `${n} ${n === 1 ? 'player' : 'players'}`;

export default function DemoAuctionPage() {
  const params = useParams();
  const router = useRouter();
  const code = String(params.code ?? '').toUpperCase();

  const [view, setView] = useState<DemoView | null>(null);
  const [snapshot, setSnapshot] = useState<AuctionSnapshot | null>(null);
  const [votes, setVotes] = useState<AuctionVoteStatus | null>(null);
  const [feed, setFeed] = useState<DemoFeedEntry[]>([]);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bidError, setBidError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [customBid, setCustomBid] = useState('');
  const [autoPass, setAutoPass] = useState(false);
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ lotId: string; sold: boolean; teamName?: string; price?: number } | null>(null);
  const roomIdRef = useRef<string | null>(null);
  const autoPassRef = useRef(false);
  const autoPassedLot = useRef<string | null>(null);

  useEffect(() => {
    setAutoPass(localStorage.getItem(AUTO_PASS_KEY) === '1');
  }, []);
  useEffect(() => {
    autoPassRef.current = autoPass;
  }, [autoPass]);

  const loadView = useCallback(async () => {
    const res = await fetch(`/api/demo/${code}`);
    if (res.status === 401) throw new Error('Sign in to see your practice auction.');
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Practice auction not found');
    setView(data);
    setFeed((prev) => {
      const seen = new Set(data.feed.map((e: DemoFeedEntry) => e.id));
      return [...data.feed, ...prev.filter((e) => !seen.has(e.id) && e.id > (data.feed.length ? data.feed[data.feed.length - 1].id : 0))];
    });
    return data as DemoView;
  }, [code]);

  // The person's own snapshot (with their spending limit), as the live auction page fetches it.
  const loadState = useCallback(async () => {
    const res = await fetch(`/api/rooms/${code}/auction/state`);
    const data = await res.json();
    if (data.success && data.snapshot) setSnapshot(data.snapshot);
    return data.snapshot as AuctionSnapshot | undefined;
  }, [code]);

  useEffect(() => {
    let mounted = true;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let budgetKeySeen = '';
    const budgetKey = (s: AuctionSnapshot) =>
      [s.currentLot?.lotId, s.currentLot?.status, ...s.teams.map((t) => `${t.teamId}:${t.purse}:${t.playersCount}`)].join('|');

    const socket = getClientSocket();
    const join = () => {
      if (roomIdRef.current && socket.connected) socket.emit('auction:join', { roomId: roomIdRef.current });
    };

    (async () => {
      try {
        const v = await loadView();
        if (!mounted) return;
        roomIdRef.current = v.room.id;
        const s = await loadState();
        if (s) budgetKeySeen = budgetKey(s);
        join();
      } catch (err: any) {
        if (mounted) setError(err.message);
      }
    })();

    const onState = (s: AuctionSnapshot) => {
      if (!mounted || s.roomId !== roomIdRef.current) return;
      setSnapshot((prev) => (prev && s.myAffordability == null ? { ...s, myAffordability: prev.myAffordability } : s));
      const key = budgetKey(s);
      if (key !== budgetKeySeen) {
        budgetKeySeen = key;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => void loadState(), 400);
      }
      // Auto-pass: every new player is skipped at once (a bid still counts as usual).
      const lot = s.currentLot;
      if (autoPassRef.current && lot && lot.status === 'IN_AUCTION' && autoPassedLot.current !== lot.lotId) {
        autoPassedLot.current = lot.lotId;
        socket.emit('auction:vote', { roomId: s.roomId, kind: 'skip', vote: true });
      }
    };
    const onTimer = (d: { roomId: string; timerEndsAt?: string }) => {
      if (!mounted || d.roomId !== roomIdRef.current || !d.timerEndsAt) return;
      setSnapshot((prev) => (prev ? { ...prev, timerEndsAt: d.timerEndsAt! } : prev));
    };
    const onBid = (d: any) => {
      if (!mounted || d.roomId !== roomIdRef.current) return;
      setSnapshot((prev) =>
        prev && prev.currentLot && prev.currentLot.lotId === d.lotId
          ? {
              ...prev,
              timerEndsAt: d.timerEndsAt ?? prev.timerEndsAt,
              currentLot: {
                ...prev.currentLot,
                currentPrice: d.currentPrice,
                currentWinningTeamId: d.winningTeamId,
                currentWinningTeamName: d.winningTeamName,
              },
            }
          : prev
      );
    };
    const onVotes = (v: AuctionVoteStatus) => {
      if (mounted && v.roomId === roomIdRef.current) setVotes(v);
    };
    const onFeed = (d: { roomId: string; entry: DemoFeedEntry }) => {
      if (!mounted || d.roomId !== roomIdRef.current) return;
      setFeed((prev) => (prev.some((e) => e.id === d.entry.id) ? prev : [...prev.slice(-199), d.entry]));
    };
    const onSold = (d: any) => {
      if (mounted && d.roomId === roomIdRef.current) setLastResult({ lotId: d.lotId, sold: true, teamName: d.teamName, price: d.price });
    };
    const onUnsold = (d: any) => {
      if (mounted && d.roomId === roomIdRef.current) setLastResult({ lotId: d.lotId, sold: false });
    };
    const onCompleted = (d: { roomId: string }) => {
      if (!mounted || d.roomId !== roomIdRef.current) return;
      setTimeout(() => void loadView().catch(() => {}), 800);
    };
    const onClosed = (d: { roomId: string }) => {
      if (mounted && d.roomId === roomIdRef.current) setError('This practice auction was closed.');
    };
    const onAuctionError = (d: { message: string }) => {
      if (mounted) setNotice(d.message);
    };

    socket.on('connect', join);
    socket.on('auction:state', onState);
    socket.on('auction:timer-updated', onTimer);
    socket.on('auction:bid-updated', onBid);
    socket.on('auction:votes', onVotes);
    socket.on('demo:feed', onFeed);
    socket.on('auction:player-sold', onSold);
    socket.on('auction:player-unsold', onUnsold);
    socket.on('auction:completed', onCompleted);
    socket.on('room:closed', onClosed);
    socket.on('auction:error', onAuctionError);
    const tick = setInterval(() => setNow(Date.now()), 250);

    return () => {
      mounted = false;
      clearInterval(tick);
      if (refreshTimer) clearTimeout(refreshTimer);
      socket.off('connect', join);
      socket.off('auction:state', onState);
      socket.off('auction:timer-updated', onTimer);
      socket.off('auction:bid-updated', onBid);
      socket.off('auction:votes', onVotes);
      socket.off('demo:feed', onFeed);
      socket.off('auction:player-sold', onSold);
      socket.off('auction:player-unsold', onUnsold);
      socket.off('auction:completed', onCompleted);
      socket.off('room:closed', onClosed);
      socket.off('auction:error', onAuctionError);
      if (roomIdRef.current) socket.emit('auction:leave', { roomId: roomIdRef.current });
    };
  }, [loadView, loadState]);

  // A refused bid is about the player it was for: a new player starts clean.
  const currentLotId = snapshot?.currentLot?.lotId ?? null;
  useEffect(() => {
    setBidError(null);
    setCustomBid('');
  }, [currentLotId]);

  const myTeam = view?.teams.find((t) => t.isYou) ?? null;
  const teamInfo = useMemo(() => new Map((view?.teams ?? []).map((t) => [t.teamId, t])), [view]);
  const finished = Boolean(view?.room.finished || snapshot?.auctionStatus === 'AUCTION_COMPLETED');

  // Once the auction is over, the standings.
  useEffect(() => {
    if (finished && view && !view.results) {
      const t = setTimeout(() => void loadView().catch(() => {}), 600);
      return () => clearTimeout(t);
    }
  }, [finished, view, loadView]);

  const toggleAutoPass = () => {
    const next = !autoPass;
    setAutoPass(next);
    localStorage.setItem(AUTO_PASS_KEY, next ? '1' : '0');
    const lot = snapshot?.currentLot;
    if (next && lot && lot.status === 'IN_AUCTION' && snapshot?.roomId && lot.currentWinningTeamId !== myTeam?.teamId) {
      autoPassedLot.current = lot.lotId;
      getClientSocket().emit('auction:vote', { roomId: snapshot.roomId, kind: 'skip', vote: true });
    }
  };

  const placeBid = async (amount: number) => {
    const lot = snapshot?.currentLot;
    if (!lot || !myTeam) return;
    setBusy(true);
    setBidError(null);
    try {
      const res = await fetch(`/api/rooms/${code}/auction/bid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotId: lot.lotId, teamId: myTeam.teamId, amount }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Bid refused');
      setCustomBid('');
    } catch (err: any) {
      setBidError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pass = () => {
    if (!snapshot?.roomId) return;
    getClientSocket().emit('auction:vote', { roomId: snapshot.roomId, kind: 'skip', vote: true });
  };

  const playAgain = async () => {
    router.push('/demo');
  };

  if (error) {
    return (
      <div className="max-w-xl mx-auto my-16 border-t-4 border-arena-rose bg-arena-surface p-8">
        <Alert className="w-10 h-10 text-arena-rose mb-4" />
        <h2 className="font-display text-3xl leading-none tracking-wide mb-2">Practice auction unavailable</h2>
        <p className="text-sm text-arena-muted mb-6">{error}</p>
        <Link
          href="/demo"
          className="inline-flex px-6 py-2.5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
        >
          Start a new one
        </Link>
      </div>
    );
  }

  if (!view || (!snapshot && !finished)) {
    return (
      <div className="flex items-center justify-center gap-3 py-32 text-arena-muted">
        <Spinner className="w-5 h-5 animate-spin" />
        <span className="font-cond uppercase tracking-[0.14em] text-sm">Opening the auction room</span>
      </div>
    );
  }

  if (finished && view.results) {
    return <Results view={view} feed={feed} onPlayAgain={playAgain} />;
  }
  if (finished || !snapshot) {
    return (
      <div className="flex items-center justify-center gap-3 py-32 text-arena-muted">
        <Spinner className="w-5 h-5 animate-spin" />
        <span className="font-cond uppercase tracking-[0.14em] text-sm">Counting up the squads</span>
      </div>
    );
  }

  // ---- Live auction ----
  const lot = snapshot.currentLot;
  const live = lot?.status === 'IN_AUCTION';
  const hasBid = Boolean(lot?.currentWinningTeamId);
  const price = lot ? (hasBid ? lot.currentPrice : lot.basePrice) : 0;
  const inc = rushIncrement(price, snapshot.settings.auctionMode, snapshot.settings.bidIncrement);
  const minNext = lot ? (hasBid ? Math.round((lot.currentPrice + inc) * 100) / 100 : lot.basePrice) : 0;
  const leaderId = lot?.currentWinningTeamId ?? null;
  const iLead = Boolean(myTeam && leaderId === myTeam.teamId);
  const me = snapshot.teams.find((t) => t.teamId === myTeam?.teamId);
  const maxBid = snapshot.myAffordability?.maxAffordableBid ?? me?.purse ?? 0;
  const passed = Boolean(myTeam && votes?.lotId === lot?.lotId && votes?.skip.teamIds.includes(myTeam.teamId));
  const remainingMs = snapshot.timerEndsAt ? Math.max(0, Date.parse(snapshot.timerEndsAt) - now) : 0;
  const seconds = Math.ceil(remainingMs / 1000);
  const countdownMs = (snapshot.settings.baseCountdownSeconds || 15) * 1000;
  const timerShare = Math.min(1, remainingMs / countdownMs);
  // The first seconds of each player are yours: the AI clubs wait for your opening bid or pass.
  const openingMs = live && !hasBid && !passed ? Math.max(0, OPENING_WINDOW_MS - (countdownMs - remainingMs)) : 0;
  const result = lot && lastResult?.lotId === lot.lotId ? lastResult : null;
  const quick = [minNext, minNext + inc, minNext + 2 * inc, minNext + 5 * inc].map((x) => Math.round(x * 100) / 100);
  const canBid = live && !iLead && !busy && minNext <= maxBid;

  return (
    <div>
      <section className="band pitch-marks">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="min-w-0">
            <p className="kicker flex items-center gap-2 mb-2">
              <span className="inline-block w-6 h-[3px] bg-arena-green" />
              Practice auction &middot; {view.teams.length - 1} AI {view.teams.length === 2 ? 'club' : 'clubs'}
            </p>
            <h1 className="font-display text-[40px] sm:text-5xl leading-[0.9] tracking-wide break-words">{myTeam?.name ?? 'Your club'}</h1>
          </div>
          <dl className="grid grid-cols-3 gap-6 text-right">
            {[
              ['Budget left', money(me?.purse)],
              ['Squad', `${me?.playersCount ?? 0}/${snapshot.settings.maxPlayers}`],
              ['Max bid now', money(maxBid)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="kicker">{label}</dt>
                <dd className="font-display text-3xl leading-none tracking-wide num">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 min-w-0 space-y-6">
          {notice && (
            <div className="p-3 border-l-4 border-arena-rose bg-arena-rose/5 text-arena-rose text-xs font-semibold flex justify-between gap-3">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {/* The player on the block */}
          <div className="band notch">
            {lot ? (
              <div className="relative p-5 sm:p-6">
                <div className="flex gap-5">
                  <div className="w-24 h-28 shrink-0 bg-white/10 overflow-hidden flex items-center justify-center">
                    <PlayerPhoto photoUrl={lot.player.photoUrl} name={lot.player.name} className="w-full h-full object-cover">
                      <span className="font-display text-4xl text-white/70">{initials(lot.player.name)}</span>
                    </PlayerPhoto>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="kicker">
                      Round {lot.roundNumber} &middot; lot {lot.lotOrder}
                      {lot.isReintroduced ? ' · back again' : ''}
                    </p>
                    <h2 className="font-display text-4xl sm:text-5xl leading-[0.9] tracking-wide break-words">{lot.player.name}</h2>
                    <p className="mt-1 font-cond font-semibold uppercase tracking-[0.1em] text-white/70 text-sm">
                      {lot.player.primaryPosition}
                      {lot.player.secondaryPosition ? ` / ${lot.player.secondaryPosition}` : ''} &middot; {lot.player.nationality} &middot; {lot.player.age}
                    </p>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-[1fr_auto] items-end gap-4">
                  <div>
                    <p className="kicker">{hasBid ? 'Highest bid' : 'Opening price'}</p>
                    <p className="font-display text-6xl leading-none tracking-wide num">{money(price)}</p>
                    <p className="mt-1 text-sm text-white/70 flex items-center gap-2 min-h-[24px]">
                      {leaderId ? (
                        <>
                          <TeamCrest name={lot.currentWinningTeamName ?? ''} size={18} />
                          <span className={iLead ? 'text-signal font-semibold' : ''}>
                            {iLead ? 'You lead' : lot.currentWinningTeamName}
                          </span>
                        </>
                      ) : (
                        <span>No bids yet</span>
                      )}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="kicker">Clock</p>
                    <p className={`font-display text-5xl leading-none num ${live && seconds <= 5 ? 'text-signal-danger' : ''}`}>
                      {live ? `${seconds}s` : '–'}
                    </p>
                  </div>
                </div>
                <div className="mt-3 h-1.5 bg-white/10">
                  <div
                    className={`h-full transition-[width] duration-200 ${seconds <= 5 ? 'bg-arena-rose' : 'bg-arena-green'}`}
                    style={{ width: `${live ? timerShare * 100 : 0}%` }}
                  />
                </div>

                {!live && (
                  <div className="absolute inset-0 flex items-center justify-center bg-ink/85">
                    <div className="text-center px-6">
                      <p className="kicker">{result?.sold || lot.status === 'SOLD' ? 'Sold' : 'Unsold'}</p>
                      <p className="font-display text-5xl leading-none tracking-wide">
                        {result?.sold || lot.status === 'SOLD'
                          ? `${result?.teamName ?? lot.currentWinningTeamName ?? ''}`
                          : 'Nobody bought him'}
                      </p>
                      {(result?.sold || lot.status === 'SOLD') && (
                        <p className="mt-1 font-cond text-xl text-white/80 num">{money(result?.price ?? lot.currentPrice)}</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center text-white/70 font-cond uppercase tracking-[0.14em] text-sm">Next player coming up</div>
            )}
          </div>

          {/* Your bidding */}
          <div className="border-2 border-ink p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="kicker">Your move</p>
              <label className="flex items-center gap-2 text-xs font-cond font-bold uppercase tracking-[0.12em] cursor-pointer select-none">
                <input type="checkbox" checked={autoPass} onChange={toggleAutoPass} className="accent-[rgb(var(--c-accent))]" />
                Auto-pass every player
              </label>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {quick.map((amount, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={!canBid || amount > maxBid}
                  onClick={() => void placeBid(amount)}
                  className={`h-12 rounded-full font-cond font-bold text-sm uppercase tracking-[0.1em] transition-colors press disabled:opacity-30 ${
                    i === 0 ? 'bg-arena-green text-white hover:bg-arena-green-hover' : 'border-2 border-ink text-ink hover:bg-ink hover:text-white'
                  }`}
                >
                  {i === 0 ? <span className="inline-flex items-center gap-1.5"><Gavel className="w-4 h-4" />Bid {money(amount)}</span> : money(amount)}
                </button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const amount = Number(customBid);
                if (amount > 0) void placeBid(amount);
              }}
            >
              <input
                type="number"
                step="0.5"
                min={minNext}
                inputMode="decimal"
                placeholder={`Your own bid (from ${money(minNext)})`}
                value={customBid}
                onChange={(e) => setCustomBid(e.target.value)}
                className="flex-1 min-w-0 h-11 px-4 bg-arena-surface border-0 border-b-2 border-hairline focus:border-arena-green focus:outline-none text-sm"
              />
              <button
                type="submit"
                disabled={!canBid || !customBid}
                className="h-11 px-5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] disabled:opacity-30 press"
              >
                Bid
              </button>
              <button
                type="button"
                disabled={!live || passed}
                onClick={pass}
                className="h-11 px-5 rounded-full border-2 border-ink text-ink font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-ink hover:text-white transition-colors disabled:opacity-30 press inline-flex items-center gap-1.5"
              >
                {passed ? <Check className="w-4 h-4" /> : <Skip className="w-4 h-4" />}
                {passed ? (iLead ? 'Waiting' : 'Passed') : iLead ? 'Close it now' : 'Pass'}
              </button>
            </form>
            <p className="text-xs text-arena-muted min-h-[16px]">
              {bidError
                ? <span className="text-arena-rose font-semibold">{bidError}</span>
                : !live
                  ? 'The next player is on his way.'
                  : iLead
                    ? 'You hold the highest bid. "Close it now" sells him to you as soon as every AI club has dropped out.'
                    : minNext > maxBid
                      ? `You cannot go to ${money(minNext)}: you must keep money to complete your eleven.`
                      : passed
                        ? 'You passed on him. You can still bid until the clock runs out.'
                        : openingMs > 0
                          ? `Your opening: the AI clubs hold off for ${Math.ceil(openingMs / 1000)}s. Bid ${money(minNext)} to open, or pass.`
                          : `Next bid at least ${money(minNext)}. You can bid up to ${money(maxBid)} on him.`}
            </p>
          </div>

          <Feed feed={feed} myTeamId={myTeam?.teamId ?? null} />
        </div>

        {/* The clubs */}
        <aside className="lg:col-span-5 min-w-0">
          <p className="kicker mb-3">The clubs</p>
          <ul className="ledger border-y-2 border-ink">
            {[...snapshot.teams]
              .sort((a, b) => Number(b.teamId === myTeam?.teamId) - Number(a.teamId === myTeam?.teamId))
              .map((t) => {
                const info = teamInfo.get(t.teamId);
                const spentShare = t.initialPurse > 0 ? (t.initialPurse - t.purse) / t.initialPurse : 0;
                const open = openTeam === t.teamId;
                const leading = leaderId === t.teamId && live;
                return (
                  <li key={t.teamId} className={leading ? 'bg-arena-surface' : ''}>
                    <button
                      type="button"
                      onClick={() => setOpenTeam(open ? null : t.teamId)}
                      aria-expanded={open}
                      className="w-full text-left py-3 px-2 grid grid-cols-[auto_1fr_auto] gap-3 items-center"
                    >
                      <TeamCrest name={t.teamName} size={30} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="font-cond font-bold uppercase tracking-[0.06em] truncate">{t.teamName}</span>
                          {leading && <Gavel className="w-3.5 h-3.5 text-arena-green shrink-0" />}
                        </span>
                        <span className="block text-xs text-arena-muted">
                          {info?.isYou ? 'You' : info?.personalityLabel ?? 'AI'} &middot; {playersLabel(t.playersCount)}
                        </span>
                        <span className="mt-1.5 block h-1 bg-arena-hover" aria-hidden>
                          <span className="block h-full bg-arena-green" style={{ width: `${Math.min(100, spentShare * 100)}%` }} />
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-display text-2xl leading-none num">{money(t.purse)}</span>
                        <span className="flex items-center justify-end gap-1 text-[11px] text-arena-muted">
                          {Math.round(spentShare * 100)}% spent
                          <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
                        </span>
                      </span>
                    </button>
                    {open && (
                      <div className="px-2 pb-3">
                        {info?.personalityBlurb && <p className="text-xs text-arena-muted mb-2">{info.personalityBlurb}</p>}
                        {t.purchasedPlayers.length === 0 ? (
                          <p className="text-xs text-arena-muted">No players yet.</p>
                        ) : (
                          <ul className="text-sm">
                            {t.purchasedPlayers.map((p) => (
                              <li key={p.id} className="flex justify-between gap-3 py-1">
                                <span className="truncate">
                                  <span className="inline-block w-10 font-cond font-bold text-xs text-arena-muted">{p.primaryPosition}</span>
                                  {p.name}
                                </span>
                                <span className="font-cond num">{money(p.price)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
          </ul>
          <p className="mt-3 text-xs text-arena-muted">
            AI clubs aim to spend most of their budget and to finish with a legal eleven. Tap a club to see its signings.
          </p>
        </aside>
      </div>
    </div>
  );
}

const FEED_STYLE: Record<string, string> = {
  lot: 'border-hairline',
  bid: 'border-arena-green',
  pass: 'border-hairline',
  sold: 'border-ink',
  unsold: 'border-hairline',
  info: 'border-ink',
};

function Feed({ feed, myTeamId, limit = 40 }: { feed: DemoFeedEntry[]; myTeamId: string | null; limit?: number }) {
  const items = feed.slice(-limit).reverse();
  return (
    <div>
      <p className="kicker mb-3">Activity</p>
      {items.length === 0 ? (
        <p className="text-sm text-arena-muted">The AI clubs are studying the first player.</p>
      ) : (
        <ol className="space-y-1.5" aria-live="polite">
          {items.map((e) => (
            <li
              key={e.id}
              className={`pl-3 border-l-[3px] text-sm leading-snug ${FEED_STYLE[e.kind] ?? 'border-hairline'} ${
                e.kind === 'lot' || e.kind === 'unsold' || e.kind === 'pass' ? 'text-arena-muted' : 'text-ink'
              } ${e.kind === 'sold' ? 'font-semibold' : ''} ${e.teamId && e.teamId === myTeamId ? 'bg-arena-surface' : ''}`}
            >
              {e.kind === 'bid' && e.motive === 'push' && (
                <span className="mr-1.5 font-cond font-bold text-[10px] uppercase tracking-[0.12em] text-arena-rose">Tactical</span>
              )}
              {e.kind === 'bid' && e.jump && (
                <span className="mr-1.5 font-cond font-bold text-[10px] uppercase tracking-[0.12em] text-arena-green">Jump</span>
              )}
              {e.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Results({ view, feed, onPlayAgain }: { view: DemoView; feed: DemoFeedEntry[]; onPlayAgain: () => void }) {
  const results = view.results ?? [];
  const winner = results[0];
  const me = results.find((r) => r.isYou);
  const [open, setOpen] = useState<string | null>(me?.teamId ?? null);
  const best = Math.max(1, ...results.map((r) => r.score));

  return (
    <div>
      <section className="band pitch-marks band-pitch">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="min-w-0">
            <p className="kicker flex items-center gap-2 mb-2">
              <span className="inline-block w-6 h-[3px] bg-arena-green" />
              Practice auction &middot; final standings
            </p>
            <h1 className="font-display text-[44px] sm:text-6xl leading-[0.88] tracking-wide break-words flex items-center gap-3">
              <Trophy className="w-10 h-10 shrink-0" />
              {winner ? (winner.isYou ? 'YOU WIN' : `${winner.name.toUpperCase()} WIN`) : 'RESULTS'}
            </h1>
            {me && (
              <p className="mt-3 text-sm text-white/70">
                You finished {me.rank === 1 ? 'first' : `#${me.rank} of ${results.length}`} with a squad strength of {me.score.toFixed(1)}
                {me.canFieldEleven ? '' : ' (without a legal eleven)'}, spending {money(me.spent)}.
              </p>
            )}
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onPlayAgain}
              className="h-11 px-5 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors flex items-center gap-1.5 press"
            >
              <Retry className="w-4 h-4" />
              Play again
            </button>
            <Link
              href="/dashboard"
              className="h-11 px-5 rounded-full border border-white/25 hover:border-white text-white font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors flex items-center press"
            >
              Dashboard
            </Link>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 min-w-0">
          <p className="kicker mb-3">Squad comparison</p>
          <ol className="ledger border-y-2 border-ink">
            {results.map((r) => {
              const isOpen = open === r.teamId;
              return (
                <li key={r.teamId} className={r.isYou ? 'bg-arena-surface' : ''}>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : r.teamId)}
                    aria-expanded={isOpen}
                    className="w-full text-left py-3 px-2 grid grid-cols-[2rem_auto_1fr_auto] gap-3 items-center"
                  >
                    <span className="font-display text-3xl leading-none num text-arena-muted">{r.rank}</span>
                    <TeamCrest name={r.name} size={30} />
                    <span className="min-w-0">
                      <span className="block font-cond font-bold uppercase tracking-[0.06em] truncate">
                        {r.name} {r.isYou && <span className="text-arena-green">(you)</span>}
                      </span>
                      <span className="block text-xs text-arena-muted">
                        {r.personalityLabel ?? 'Your club'} &middot; {playersLabel(r.players)}
                        {r.players > 0 ? ` · ${r.formation}` : ''}
                        {r.canFieldEleven ? '' : ' · no legal eleven'} &middot; spent {money(r.spent)} ({Math.round((r.spent / r.initialPurse) * 100)}%)
                      </span>
                      <span className="mt-1.5 block h-1.5 bg-arena-hover" aria-hidden>
                        <span className={`block h-full ${r.rank === 1 ? 'bg-arena-green' : 'bg-ink'}`} style={{ width: `${(r.score / best) * 100}%` }} />
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block font-display text-3xl leading-none num">{r.score.toFixed(1)}</span>
                      <span className="kicker">strength</span>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="px-2 pb-4 grid sm:grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="kicker mb-1">Best eleven</p>
                        <ul>
                          {r.eleven.map((slot, i) => (
                            <li key={i} className="flex justify-between gap-3 py-0.5">
                              <span className="truncate">
                                <span className="inline-block w-10 font-cond font-bold text-xs text-arena-muted">{slot.position}</span>
                                {slot.player ? slot.player.name : <span className="text-arena-rose">empty</span>}
                              </span>
                              <span className="font-cond num">{slot.player ? money(slot.player.price) : ''}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="kicker mb-1">Bench</p>
                        {r.bench.length === 0 ? (
                          <p className="text-arena-muted">Nobody.</p>
                        ) : (
                          <ul>
                            {r.bench.map((p) => (
                              <li key={p.id} className="flex justify-between gap-3 py-0.5">
                                <span className="truncate">
                                  <span className="inline-block w-10 font-cond font-bold text-xs text-arena-muted">{p.position}</span>
                                  {p.name}
                                </span>
                                <span className="font-cond num">{money(p.price)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="mt-2 text-arena-muted">Money left: {money(r.purseLeft)}</p>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-xs text-arena-muted">
            Strength: 90% the average quality of the best legal eleven the squad can field (an empty place counts as
            nothing), 10% its three best substitutes. Equal strength goes to the club with more money left.
          </p>
        </div>
        <div className="lg:col-span-4 min-w-0">
          <Feed feed={feed} myTeamId={me?.teamId ?? null} limit={25} />
        </div>
      </div>
    </div>
  );
}
