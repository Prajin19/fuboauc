import React from 'react';
import Link from 'next/link';
import { ArrowRight, Gavel, Team, Trophy } from '@/components/icons';
import { StatStrip } from '@/components/ui/StatStrip';
import { redirectSignedInToDashboard } from '@/lib/signed-in-redirect';

/** How every room runs, in order (the server drives each step). */
const MATCHDAY = [
  ['Lobby', 'Form franchises, solo or with friends. Ready up.'],
  ['Live auction', 'Players go under the hammer, lot by lot, on a shared clock.'],
  ['Transfer window', 'Swap players between franchises. Skip it when everyone is done.'],
  ['Final XI', 'Pick a formation and drag your eleven onto the pitch.'],
  ['Tournament', 'Matches are simulated one by one. The table decides.'],
];

const FEATURES = [
  {
    icon: Gavel,
    title: 'Live Auction Engine',
    text: 'Fast-paced real-time bidding with server-synchronized countdowns, anti-sniping extensions, and atomic concurrency safety.',
  },
  {
    icon: Team,
    title: 'Collaborative Squads',
    text: 'Play solo or team up with friends. Form collaborative franchises, elect captains, and coordinate bidding in real time.',
  },
  {
    icon: Trophy,
    title: 'Simulated Tournaments',
    text: 'Pick your final 11 on the tactical pitch, test chemistry and attributes in full league and knockout tournaments with match reports.',
  },
];

/** The landing page is for visitors: someone already signed in goes straight to the dashboard. */
export default async function HomePage() {
  await redirectSignedInToDashboard();
  return (
    <div>
      {/* Hero: the pitch at night, the headline, and the order of play */}
      <section className="band band-pitch pitch-marks">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-16 sm:pt-20 sm:pb-24 grid lg:grid-cols-12 gap-12 items-end">
          <div className="lg:col-span-7 animate-rise">
            <p className="kicker flex items-center gap-2 mb-5">
              <span className="inline-block w-6 h-[3px] bg-arena-green" />
              Real-time football auction simulator
            </p>
            <h1 className="font-display text-[64px] sm:text-[88px] lg:text-[104px] leading-[0.84] tracking-wide">
              The IPL-style
              <br />
              football <span className="text-signal">auction</span>
              <br />
              arena
            </h1>
            <p className="mt-6 text-base sm:text-lg text-white/65 max-w-xl leading-relaxed">
              Create public or private rooms, place high-stakes live bids on legendary and modern stars, negotiate player
              trades, craft your tactical XI on the pitch, and simulate tournament championship matches.
            </p>
            <div className="mt-9 flex flex-col sm:flex-row gap-3">
              <Link
                href="/register"
                className="slot-cta h-12 px-7 rounded-full bg-arena-green text-white font-cond text-base font-bold uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-2 press group"
              >
                Enter the Arena
                <ArrowRight className="w-5 h-5 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                href="/dashboard"
                className="h-12 px-7 rounded-full border border-white/30 text-white font-cond text-base font-semibold uppercase tracking-[0.12em] hover:border-white transition-colors flex items-center justify-center press"
              >
                Open Dashboard
              </Link>
            </div>
          </div>

          {/* Order of play */}
          <ol className="lg:col-span-5 ledger border-y border-white/15 animate-rise [animation-delay:120ms]">
            {MATCHDAY.map(([title, text], i) => (
              <li key={title} className="group flex items-start gap-4 py-3.5">
                <span className="font-display text-3xl leading-none text-white/25 group-hover:text-signal transition-colors w-9">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="min-w-0">
                  <span className="block font-cond text-base font-bold uppercase tracking-[0.12em]">{title}</span>
                  <span className="block text-sm text-white/55">{text}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Key figures */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-px">
        <StatStrip
          className="bg-canvas"
          stats={[
            { label: 'Curated players', value: '348' },
            { label: 'Positional auction pools', value: '7/Round' },
            { label: 'Atomic player trades', value: 'Mutual' },
            { label: 'Tactical XI tournaments', value: 'Simulated', accent: true },
          ]}
        />
      </section>

      {/* Features: an editorial row, not three boxes */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <div className="grid lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4">
            <p className="kicker mb-3">Under the hood</p>
            <h2 className="font-display text-5xl leading-[0.9] tracking-wide">Engineered for authentic football passion</h2>
            <p className="mt-4 text-sm text-arena-muted leading-relaxed max-w-sm">
              Every room runs an independent weighted randomization engine and authoritative real-time bidding state machine.
            </p>
          </div>
          <div className="lg:col-span-8 grid sm:grid-cols-3 gap-x-8 gap-y-10">
            {FEATURES.map(({ icon: Icon, title, text }, i) => (
              <article key={title} className="group border-t-2 border-ink pt-4">
                <div className="flex items-center justify-between mb-8">
                  <span className="font-cond text-sm font-bold text-arena-green">{String(i + 1).padStart(2, '0')}</span>
                  <Icon className="w-7 h-7 text-ink transition-transform duration-300 group-hover:-translate-y-1" />
                </div>
                <h3 className="font-display text-2xl leading-none tracking-wide mb-2">{title}</h3>
                <p className="text-sm text-arena-muted leading-relaxed">{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
