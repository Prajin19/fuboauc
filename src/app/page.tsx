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
      {/* Background radial gradient glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[500px] bg-arena-cyan/10 blur-[130px] rounded-full pointer-events-none" />
      <div className="absolute top-2/3 right-10 w-[500px] h-[400px] bg-arena-green/10 blur-[120px] rounded-full pointer-events-none" />

      {/* Hero Section */}
      <section className="relative pt-20 pb-28 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto text-center">
        <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-arena-card border border-arena-cyan/30 text-arena-cyan text-xs font-semibold uppercase tracking-wider mb-8 shadow-cyan-glow">
          <Zap className="w-4 h-4 text-arena-cyan animate-pulse" />
          <span>Real-Time Football Auction Simulator</span>
        </div>

        <h1 className="text-4xl sm:text-6xl lg:text-7xl font-black text-white tracking-tight uppercase font-display max-w-5xl mx-auto leading-none">
          THE ULTIMATE <span className="text-transparent bg-clip-text bg-gradient-to-r from-arena-cyan via-white to-arena-green">IPL-STYLE FOOTBALL</span> AUCTION ARENA
        </h1>

        <p className="mt-6 text-lg sm:text-xl text-arena-muted max-w-3xl mx-auto leading-relaxed">
          Create public or private rooms, place high-stakes live bids on legendary and modern stars,
          negotiate player trades, craft your tactical XI on the pitch, and simulate tournament championship matches.
        </p>

        <div className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-4">
          <Link
            href="/register"
            className="w-full sm:w-auto px-8 py-4 rounded-xl bg-gradient-to-r from-arena-cyan to-arena-green text-arena-dark font-extrabold text-base uppercase tracking-wider hover:opacity-95 transition-all shadow-cyan-glow flex items-center justify-center gap-2"
          >
            <span>Enter The Arena</span>
            <ArrowRight className="w-5 h-5" />
          </Link>
          <Link
            href="/dashboard"
            className="w-full sm:w-auto px-8 py-4 rounded-xl bg-arena-card border border-arena-cardBorder text-white font-bold text-base hover:border-arena-cyan transition-all flex items-center justify-center gap-2"
          >
            <span>Open User Dashboard</span>
          </Link>
        </div>

        {/* Live Feature Metrics Strip */}
        <div className="mt-20 grid grid-cols-2 md:grid-cols-4 gap-4 max-w-4xl mx-auto">
          <div className="bg-arena-card/70 border border-arena-cardBorder rounded-xl p-5 text-center">
            <span className="text-3xl font-black text-arena-cyan font-display block">200+</span>
            <span className="text-xs uppercase tracking-wider text-arena-muted font-medium mt-1 block">Curated Players</span>
          </div>
          <div className="bg-arena-card/70 border border-arena-cardBorder rounded-xl p-5 text-center">
            <span className="text-3xl font-black text-arena-green font-display block">7/ROUND</span>
            <span className="text-xs uppercase tracking-wider text-arena-muted font-medium mt-1 block">Positional Auction Pools</span>
          </div>
          <div className="bg-arena-card/70 border border-arena-cardBorder rounded-xl p-5 text-center">
            <span className="text-3xl font-black text-arena-gold font-display block">MUTUAL</span>
            <span className="text-xs uppercase tracking-wider text-arena-muted font-medium mt-1 block">Atomic Player Trades</span>
          </div>
          <div className="bg-arena-card/70 border border-arena-cardBorder rounded-xl p-5 text-center">
            <span className="text-3xl font-black text-arena-rose font-display block">SIMULATED</span>
            <span className="text-xs uppercase tracking-wider text-arena-muted font-medium mt-1 block">Tactical XI Tournaments</span>
          </div>
        </div>
      </section>

      {/* Feature Showcase Grid */}
      <section className="py-20 bg-arena-surface/40 border-y border-arena-cardBorder/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <h2 className="text-2xl sm:text-4xl font-black uppercase text-white font-display">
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
              <h3 className="text-xl font-bold text-white mb-2 font-display">Live Auction Engine</h3>
              <p className="text-sm text-arena-muted leading-relaxed">
                Fast-paced real-time bidding with server-synchronized countdowns, anti-sniping extensions, and atomic concurrency safety.
              </p>
            </div>

            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-7 relative hover:border-arena-green/50 transition-colors group">
              <div className="w-12 h-12 rounded-xl bg-arena-green/10 border border-arena-green/30 flex items-center justify-center text-arena-green mb-6 group-hover:scale-110 transition-transform">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2 font-display">Collaborative Squads</h3>
              <p className="text-sm text-arena-muted leading-relaxed">
                Play solo or team up with friends. Form collaborative franchises, elect captains, and coordinate bidding in real time.
              </p>
            </div>

            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-7 relative hover:border-arena-gold/50 transition-colors group">
              <div className="w-12 h-12 rounded-xl bg-arena-gold/10 border border-arena-gold/30 flex items-center justify-center text-arena-gold mb-6 group-hover:scale-110 transition-transform">
                <Trophy className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2 font-display">Simulated Tournaments</h3>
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
