'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, ArrowRight, Gavel, Spinner } from '@/components/icons';
import { Masthead } from '@/components/ui/Masthead';
import { MAX_AI_TEAMS, PERSONALITY_ORDER, PERSONALITY_PROFILES } from '@/modules/demo/ai-personalities';

const BUDGETS = [100, 200, 300, 500, 750, 1000];

/** Practice auction setup: how many AI teams, everyone's budget, and the person's team name. */
export default function DemoSetupPage() {
  const router = useRouter();
  const [aiTeams, setAiTeams] = useState(3);
  const [budget, setBudget] = useState(100);
  const [teamName, setTeamName] = useState('');
  const [current, setCurrent] = useState<{ code: string; status: string } | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/demo')
      .then(async (res) => {
        if (res.status === 401) return setSignedIn(false);
        const data = await res.json();
        setSignedIn(true);
        if (data.success) setCurrent(data.demo);
      })
      .catch(() => setSignedIn(true));
  }, []);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiTeams, budget, teamName: teamName.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not start the practice auction');
      router.push(`/demo/${data.code}`);
    } catch (err: any) {
      setError(err.message || 'Could not start the practice auction');
      setLoading(false);
    }
  };

  if (signedIn === false) {
    return (
      <div className="max-w-xl mx-auto my-16 border-t-4 border-arena-rose bg-arena-surface p-8">
        <Alert className="w-10 h-10 text-arena-rose mb-4" />
        <h2 className="font-display text-3xl leading-none tracking-wide mb-2">Sign in to practise</h2>
        <p className="text-sm text-arena-muted mb-6">A practice auction is yours alone: sign in to start one.</p>
        <Link
          href="/login"
          className="inline-flex px-6 py-2.5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
        >
          Go to Sign In
        </Link>
      </div>
    );
  }

  const nameOk = teamName.trim().length >= 2 && teamName.trim().length <= 30;
  // The room draws the styles in a random order (demo.service createDemoRoom): say how many play.
  const styleNote =
    aiTeams < PERSONALITY_ORDER.length
      ? `Your ${aiTeams === 1 ? 'AI club gets one' : `${aiTeams} AI clubs get ${aiTeams}`} of these styles, drawn at random.`
      : aiTeams === PERSONALITY_ORDER.length
        ? 'One AI club of each style.'
        : 'Every style plays, and some appear twice.';

  return (
    <div>
      <Masthead
        back={{ href: '/dashboard', label: 'Dashboard' }}
        kicker="Practice auction"
        title="TAKE ON THE AI MANAGERS"
        subtitle="A live Rush auction against AI clubs that read the market, chase the gaps in their elevens, jump the bidding and make you pay for the players you need. Nothing here touches your rooms."
      />

      <form onSubmit={start} className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 grid lg:grid-cols-[minmax(0,1fr)_320px] gap-10 items-start">
        <div className="space-y-12 min-w-0">
          {current && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-l-4 border-arena-green bg-arena-surface">
              <p className="text-sm">
                {current.status === 'COMPLETED'
                  ? 'Your last practice auction is finished.'
                  : 'You have a practice auction in progress.'}{' '}
                <span className="text-arena-muted">Starting a new one replaces it.</span>
              </p>
              <Link
                href={`/demo/${current.code}`}
                className="inline-flex items-center gap-1.5 font-cond font-bold text-sm uppercase tracking-[0.12em] text-arena-green grow-line"
              >
                {current.status === 'COMPLETED' ? 'See the results' : 'Back to it'}
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}

          {error && (
            <div className="p-4 border-l-4 border-arena-rose bg-arena-rose/5 flex items-center gap-3 text-arena-rose text-xs font-semibold">
              <Alert className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <section className="space-y-6">
            <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
              <span className="text-arena-green">01</span>
              <span>Your club</span>
            </h2>
            <div>
              <label htmlFor="demo-team-name" className="kicker block mb-2">
                Team name *
              </label>
              <input
                id="demo-team-name"
                type="text"
                required
                maxLength={30}
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="e.g. Riverside FC"
                className="w-full bg-transparent border-0 border-b-2 border-hairline px-0 py-2 font-display text-4xl leading-none tracking-wide text-ink placeholder:text-hairline focus:outline-none focus:border-arena-green transition-colors"
              />
            </div>
          </section>

          <section className="space-y-6">
            <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
              <span className="text-arena-green">02</span>
              <span>Opponents</span>
            </h2>
            <div>
              <p className="kicker mb-2">AI teams</p>
              <div className="grid grid-cols-7 gap-1 p-1 border-2 border-ink rounded-full" role="radiogroup" aria-label="Number of AI teams">
                {Array.from({ length: MAX_AI_TEAMS }, (_, i) => i + 1).map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={aiTeams === n}
                    onClick={() => setAiTeams(n)}
                    className={`h-10 rounded-full font-cond font-bold text-base transition-colors press ${
                      aiTeams === n ? 'bg-ink text-white' : 'text-arena-muted hover:text-ink'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-arena-muted">
                {aiTeams + 1} clubs in the room. More rivals means fewer good players each and fiercer bidding.
              </p>
            </div>

            <div>
              <p className="kicker mb-3">Their styles</p>
              <ul className="ledger">
                {PERSONALITY_ORDER.map((p) => (
                  <li key={p} className="py-3 grid grid-cols-[150px_1fr] gap-4 items-baseline">
                    <span className="font-cond font-bold uppercase tracking-[0.08em] text-ink">{PERSONALITY_PROFILES[p].label}</span>
                    <span className="text-sm text-arena-muted">{PERSONALITY_PROFILES[p].blurb}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-arena-muted">{styleNote}</p>
            </div>
          </section>

          <section className="space-y-6">
            <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-3xl leading-none tracking-wide text-ink">
              <span className="text-arena-green">03</span>
              <span>Budget</span>
            </h2>
            <div>
              <div className="flex items-baseline justify-between mb-3">
                <label htmlFor="demo-budget" className="kicker">
                  Starting tokens per club
                </label>
                <span className="font-display text-4xl leading-none tracking-wide text-ink num">${budget}M</span>
              </div>
              <input
                id="demo-budget"
                type="range"
                min={100}
                max={1000}
                step={50}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="w-full accent-[rgb(var(--c-accent))]"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                {BUDGETS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBudget(b)}
                    className={`h-8 px-4 rounded-full border font-cond font-bold text-xs uppercase tracking-[0.12em] transition-colors press ${
                      budget === b ? 'border-ink bg-ink text-white' : 'border-hairline text-arena-muted hover:border-ink hover:text-ink'
                    }`}
                  >
                    ${b}M
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs text-arena-muted">
                Every club gets the same budget. Player prices do not change with it, so a bigger budget means richer bidding wars.
              </p>
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-20 band">
          <div className="relative p-6">
            <p className="kicker mb-2">Match sheet</p>
            <p className="font-display text-4xl leading-[0.9] tracking-wide break-words">{teamName.trim() || 'Your club'}</p>
            <dl className="ledger-dark mt-5 text-sm">
              {[
                ['Opponents', `${aiTeams} AI ${aiTeams === 1 ? 'club' : 'clubs'}`],
                ['Budget', `$${budget}M each`],
                ['Mode', 'Rush auction'],
                ['Squad', '11 to 18 players'],
                ['Clock', '15s a player'],
                ['Winner', 'Strongest squad'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="kicker">{label}</dt>
                  <dd className="font-cond font-semibold uppercase tracking-[0.06em] text-right">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-xs text-white/60 leading-relaxed">
              The strongest squad wins: mostly the best eleven it can field, plus its best substitutes. A squad that cannot
              field a legal eleven loses the empty places.
            </p>
            <div className="mt-6 grid gap-2">
              <button
                type="submit"
                disabled={loading || !nameOk}
                className="h-12 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.14em] hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-2 disabled:opacity-40 press"
              >
                {loading ? <Spinner className="w-4 h-4 animate-spin" /> : <Gavel className="w-4 h-4" />}
                <span>{loading ? 'Drawing the pool' : 'Start the auction'}</span>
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
