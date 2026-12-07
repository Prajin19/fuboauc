'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Trophy,
  ArrowLeft,
  Coins,
  Shield,
  Clock,
  Sparkles,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import PlayerCard from '@/components/player-card/PlayerCard';

export default function PlayerDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [player, setPlayer] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/players/${id}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.player) {
          setPlayer(data.player);
        } else {
          setError(data.error || 'Player not found');
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-arena-cyan animate-spin" />
        <span className="text-xs text-arena-muted uppercase tracking-wider font-semibold">
          Accessing Player Profile...
        </span>
      </div>
    );
  }

  if (error || !player) {
    return (
      <div className="max-w-md mx-auto my-16 p-8 bg-arena-card border border-arena-cardBorder rounded-2xl text-center">
        <AlertCircle className="w-12 h-12 text-arena-rose mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white uppercase font-display">Player Not Found</h2>
        <p className="text-xs text-arena-muted mt-2 mb-6">{error || 'Could not locate player profile'}</p>
        <Link
          href="/players"
          className="px-5 py-2.5 rounded-xl bg-arena-cyan text-arena-dark font-bold text-xs uppercase"
        >
          Return to Catalog
        </Link>
      </div>
    );
  }

  const isGK = player.primaryPosition === 'GK';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Back button */}
      <div>
        <Link
          href="/players"
          className="inline-flex items-center gap-2 text-xs font-semibold text-arena-muted hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Player Catalog</span>
        </Link>
      </div>

      <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 sm:p-10 shadow-card-depth flex flex-col md:flex-row items-center md:items-start gap-8">
        {/* Large Trading Card */}
        <div className="shrink-0">
          <PlayerCard player={player} size="lg" />
        </div>

        {/* Profile Details */}
        <div className="flex-1 space-y-6 text-center md:text-left">
          <div>
            <div className="flex items-center justify-center md:justify-start gap-2 mb-2 flex-wrap">
              <span className="px-3 py-1 rounded-full text-xs font-bold uppercase bg-arena-cyan/10 border border-arena-cyan/30 text-arena-cyan">
                {player.primaryPosition}
              </span>
              <span className="px-3 py-1 rounded-full text-xs font-bold uppercase bg-arena-surface border border-arena-cardBorder text-white">
                {player.nationality}
              </span>
              <span className="text-xs text-arena-muted">
                Age: <strong className="text-white">{player.age}</strong> &bull; Status:{' '}
                <strong className="text-white">{player.careerStatus || 'Active'}</strong>
              </span>
            </div>

            <h1 className="text-3xl sm:text-4xl font-black text-white font-display uppercase tracking-wide">
              {player.name}
            </h1>
            <p className="text-xs text-arena-muted mt-1">
              Active Career: {player.activeYears || 'Present'}
            </p>
          </div>

          {/* Biography */}
          <div className="bg-arena-surface/60 border border-arena-cardBorder/60 rounded-xl p-4">
            <h3 className="text-xs uppercase font-bold text-arena-muted tracking-wider mb-1">
              Player Biography & Playing Style
            </h3>
            <p className="text-sm text-slate-200 leading-relaxed">
              {player.bio || 'Professional football player catalog profile.'}
            </p>
          </div>

          {/* Scouting Assessment & Dossier */}
          <div>
            <h3 className="text-xs uppercase font-bold text-arena-muted tracking-wider mb-3">
              Scouting Assessment & Dossier
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="bg-arena-surface p-3 rounded-xl border border-arena-cardBorder">
                <span className="text-[10px] text-arena-muted uppercase block">Primary Position</span>
                <span className="text-lg font-black text-arena-cyan font-display">
                  {player.primaryPosition}
                </span>
              </div>
              <div className="bg-arena-surface p-3 rounded-xl border border-arena-cardBorder">
                <span className="text-[10px] text-arena-muted uppercase block">Secondary Role</span>
                <span className="text-lg font-black text-arena-green font-display">
                  {player.secondaryPosition || 'Specialist'}
                </span>
              </div>
              <div className="bg-arena-surface p-3 rounded-xl border border-arena-cardBorder">
                <span className="text-[10px] text-arena-muted uppercase block">Age / Generation</span>
                <span className="text-lg font-black text-arena-gold font-display">
                  {player.age ? `${player.age} yrs` : 'Veteran'}
                </span>
              </div>
              <div className="bg-arena-surface p-3 rounded-xl border border-arena-cardBorder">
                <span className="text-[10px] text-arena-muted uppercase block">Nationality</span>
                <span className="text-lg font-black text-purple-400 font-display">
                  {player.nationality}
                </span>
              </div>
              <div className="bg-arena-surface p-3 rounded-xl border border-arena-cardBorder">
                <span className="text-[10px] text-arena-muted uppercase block">Career Status</span>
                <span className="text-lg font-black text-orange-400 font-display">
                  {player.careerStatus || 'Active'}
                </span>
              </div>
              <div className="bg-arena-surface p-3 rounded-xl border border-arena-cardBorder">
                <span className="text-[10px] text-arena-muted uppercase block">Base Price</span>
                <span className="text-lg font-black text-arena-green font-display">
                  ${player.basePrice ? player.basePrice.toFixed(1) : '1.0'}M
                </span>
              </div>
            </div>
          </div>

          {/* Notable Clubs */}
          {player.previousClubs && (
            <div>
              <h3 className="text-xs uppercase font-bold text-arena-muted tracking-wider mb-2">
                Clubs & Franchises
              </h3>
              <div className="flex flex-wrap gap-2 justify-center md:justify-start">
                {(Array.isArray(player.previousClubs) ? player.previousClubs : []).map(
                  (club: string, idx: number) => (
                    <span
                      key={idx}
                      className="px-3 py-1 rounded-lg bg-arena-surface border border-arena-cardBorder text-xs text-white"
                    >
                      {club}
                    </span>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
