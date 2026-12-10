import React from 'react';
import Link from 'next/link';
import {
  Trophy,
  Zap,
  Users,
  Repeat,
  ShieldAlert,
  Flame,
  ArrowRight,
  TrendingUp,
  Award,
} from 'lucide-react';

export default function HomePage() {
  return (
    <div className="relative overflow-hidden">
      {/* Hero: a campaign tile (DESIGN.md): the uppercase display headline in white on ink, white pill CTA */}
      <section className="bg-ink text-white">
        <div className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pt-20 pb-24">
          <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-canvas text-ink text-xs font-medium uppercase tracking-wider mb-8">
            <Zap className="w-4 h-4" />
            <span>Real-Time Football Auction Simulator</span>
          </div>

          <h1 className="text-6xl sm:text-7xl lg:text-8xl text-white uppercase font-display max-w-5xl leading-[0.9]">
            THE ULTIMATE IPL-STYLE FOOTBALL AUCTION ARENA
          </h1>

          <p className="mt-6 text-lg sm:text-xl text-hairline max-w-3xl leading-relaxed">
            Create public or private rooms, place high-stakes live bids on legendary and modern stars,
            negotiate player trades, craft your tactical XI on the pitch, and simulate tournament championship matches.
          </p>

          <div className="mt-10 flex flex-col sm:flex-row items-center gap-3">
            <Link
              href="/register"
              className="w-full sm:w-auto h-12 px-8 rounded-full bg-canvas text-ink font-medium text-base hover:opacity-80 transition-opacity flex items-center justify-center gap-2"
            >
              <span>Enter The Arena</span>
              <ArrowRight className="w-5 h-5" />
            </Link>
            <Link
              href="/dashboard"
              className="w-full sm:w-auto h-12 px-8 rounded-full border border-white/40 text-white font-medium text-base hover:border-white transition-colors flex items-center justify-center gap-2"
            >
              <span>Open User Dashboard</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Feature Metrics Strip */}
      <section className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto py-12">
        <div className="grid grid-cols-2 md:grid-cols-4 border-l border-t border-hairline-soft">
          {[
            ['200+', 'Curated Players'],
            ['7/ROUND', 'Positional Auction Pools'],
            ['MUTUAL', 'Atomic Player Trades'],
            ['SIMULATED', 'Tactical XI Tournaments'],
          ].map(([value, label]) => (
            <div key={label} className="border-r border-b border-hairline-soft p-6">
              <span className="text-5xl text-ink font-display block leading-[0.9]">{value}</span>
              <span className="text-sm text-arena-muted font-medium mt-2 block">{label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Feature Showcase Grid */}
      <section className="py-12 bg-cloud">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl mb-10">
            <h2 className="text-4xl sm:text-5xl uppercase text-ink font-display leading-[0.9]">
              ENGINEERED FOR AUTHENTIC FOOTBALL PASSION
            </h2>
            <p className="mt-3 text-arena-muted text-sm sm:text-base">
              Every room runs an independent weighted randomization engine and authoritative real-time bidding state machine.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-7 relative hover:border-arena-cyan/50 transition-colors group">
              <div className="w-12 h-12 rounded-xl bg-arena-cyan/10 border border-arena-cyan/30 flex items-center justify-center text-arena-cyan mb-6 group-hover:scale-110 transition-transform">
                <Flame className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-ink mb-2 font-display">Live Auction Engine</h3>
              <p className="text-sm text-arena-muted leading-relaxed">
                Fast-paced real-time bidding with server-synchronized countdowns, anti-sniping extensions, and atomic concurrency safety.
              </p>
            </div>

            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-7 relative hover:border-arena-green/50 transition-colors group">
              <div className="w-12 h-12 rounded-xl bg-arena-green/10 border border-arena-green/30 flex items-center justify-center text-arena-green mb-6 group-hover:scale-110 transition-transform">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-ink mb-2 font-display">Collaborative Squads</h3>
              <p className="text-sm text-arena-muted leading-relaxed">
                Play solo or team up with friends. Form collaborative franchises, elect captains, and coordinate bidding in real time.
              </p>
            </div>

            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-7 relative hover:border-arena-gold/50 transition-colors group">
              <div className="w-12 h-12 rounded-xl bg-arena-gold/10 border border-arena-gold/30 flex items-center justify-center text-arena-gold mb-6 group-hover:scale-110 transition-transform">
                <Trophy className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-ink mb-2 font-display">Simulated Tournaments</h3>
              <p className="text-sm text-arena-muted leading-relaxed">
                Pick your final 11 on the tactical pitch, test chemistry and attributes in full league and knockout tournaments with match reports.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
