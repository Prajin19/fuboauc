'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Alert, Spinner } from '@/components/icons';
import { SectionTitle } from '@/components/ui/SectionTitle';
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
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Spinner className="w-8 h-8 text-arena-green animate-spin" />
        <span className="kicker">Accessing Player Profile...</span>
      </div>
    );
  }

  if (error || !player) {
    return (
      <div className="max-w-md mx-auto my-16 border-t-4 border-arena-rose bg-arena-surface p-8">
        <Alert className="w-10 h-10 text-arena-rose mb-3" />
        <h2 className="font-display text-3xl leading-none tracking-wide text-ink">Player Not Found</h2>
        <p className="text-sm text-arena-muted mt-2 mb-6">{error || 'Could not locate player profile'}</p>
        <Link
          href="/players"
          className="inline-flex h-10 px-5 items-center rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
        >
          Return to Catalog
        </Link>
      </div>
    );
  }

  const isGK = player.primaryPosition === 'GK';

  return (
    <div>
      {/* Hero: the card on the pitch, name and headline facts beside it */}
      <section className="band band-pitch pitch-marks">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
          {/* Back button */}
          <Link href="/players" className="kicker inline-flex items-center gap-1.5 mb-6 hover:!text-white transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Player Catalog</span>
          </Link>

          <div className="flex flex-col md:flex-row items-center md:items-end gap-8 md:gap-12">
            {/* Large Trading Card */}
            <div className="shrink-0 animate-rise">
              <PlayerCard player={player} size="lg" />
            </div>

            {/* Profile Details */}
            <div className="flex-1 min-w-0 text-center md:text-left pb-2">
              <div className="flex items-center justify-center md:justify-start gap-2 mb-3 flex-wrap">
                <span className="px-3 py-1 rounded-full bg-white text-ink font-cond text-xs font-bold uppercase tracking-[0.14em]">
                  {player.primaryPosition}
                </span>
                <span className="px-3 py-1 rounded-full border border-white/25 font-cond text-xs font-bold uppercase tracking-[0.14em]">
                  {player.nationality}
                </span>
                <span className="text-xs text-white/60">
                  Age: <strong className="text-white">{player.age}</strong> &bull; Status:{' '}
                  <strong className="text-white">{player.careerStatus || 'Active'}</strong>
                </span>
              </div>

              <h1 className="font-display text-6xl sm:text-7xl lg:text-8xl leading-[0.85] tracking-wide break-words">
                {player.name}
              </h1>
              <p className="kicker mt-3">
                Active Career: {player.activeYears || 'Present'}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 grid lg:grid-cols-12 gap-10">
        <div className="lg:col-span-7 space-y-10">
          {/* Biography */}
          <section>
            <SectionTitle index="01" title="Player Biography & Playing Style" />
            <p className="text-lg text-charcoal leading-relaxed border-l-4 border-arena-green pl-5">
              {player.bio || 'Professional football player catalog profile.'}
            </p>
          </section>

          {/* Notable Clubs */}
          {player.previousClubs && (
            <section>
              <SectionTitle index="02" title="Clubs & Franchises" />
              <ol className="ledger">
                {(Array.isArray(player.previousClubs) ? player.previousClubs : []).map(
                  (club: string, idx: number) => (
                    <li key={idx} className="flex items-center gap-4 py-2.5">
                      <span className="font-cond text-sm font-bold text-arena-muted w-6">{String(idx + 1).padStart(2, '0')}</span>
                      <span className="font-cond text-lg font-semibold uppercase tracking-[0.06em] text-ink">{club}</span>
                    </li>
                  )
                )}
              </ol>
            </section>
          )}
        </div>

        {/* Scouting Assessment & Dossier */}
        <aside className="lg:col-span-5">
          <SectionTitle index={player.previousClubs ? '03' : '02'} title="Scouting Assessment & Dossier" className="!mb-0" />
          <dl className="ledger">
            {[
              ['Primary Position', player.primaryPosition, false],
              ['Secondary Role', player.secondaryPosition || 'Specialist', false],
              ['Age / Generation', player.age ? `${player.age} yrs` : 'Veteran', false],
              ['Nationality', player.nationality, false],
              ['Career Status', player.careerStatus || 'Active', false],
              ['Base Price', `$${player.basePrice ? player.basePrice.toFixed(1) : '1.0'}M`, true],
            ].map(([label, value, accent]) => (
              <div key={label as string} className="flex items-baseline justify-between gap-4 py-3">
                <dt className="kicker">{label}</dt>
                <dd className={`font-display text-3xl leading-none tracking-wide text-right ${accent ? 'text-arena-green' : 'text-ink'}`}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
    </div>
  );
}
