'use client';

import React, { useEffect, useState } from 'react';
import { Spinner, Trophy } from '@/components/icons';
import { StatStrip } from '@/components/ui/StatStrip';
import { TeamCrest } from '@/components/ui/TeamCrest';

interface RoomResult {
  id: string;
  roomCode: string;
  roomName: string;
  teamName: string;
  format: 'LEAGUE' | 'KNOCKOUT' | 'LEAGUE_PLAYOFF';
  place: number | null;
  finish: string;
  teamCount: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  spent: number;
  squadSize: number;
  bestSigning: string | null;
  bestSigningPrice: number | null;
  topScorer: string | null;
  topScorerGoals: number | null;
  finishedAt: string;
}

const FORMAT: Record<RoomResult['format'], string> = {
  LEAGUE: 'League',
  KNOCKOUT: 'Knockout',
  LEAGUE_PLAYOFF: 'League + playoffs',
};

const money = (m: number) => `$${m.toFixed(m % 1 === 0 ? 0 : 1)}M`;

function FinishBadge({ r }: { r: RoomResult }) {
  const tone =
    r.place === 1
      ? 'bg-arena-green text-white'
      : r.place !== null && r.place <= 3
        ? 'bg-ink text-white'
        : 'border border-hairline text-charcoal';
  return (
    <span
      className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full font-cond font-bold text-xs uppercase tracking-[0.1em] whitespace-nowrap ${tone}`}
    >
      {r.place === 1 && <Trophy className="w-3.5 h-3.5" />}
      {r.finish}
    </span>
  );
}

/**
 * The signed-in user's results in finished rooms (profile page). Saved when each room's
 * tournament ends, so they stay after the room is closed.
 */
export function PastRooms() {
  const [results, setResults] = useState<RoomResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/users/results', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) setResults(data.results);
        else if (res.status === 503) setError('Past results are not set up on this server yet.');
        else setError('Could not load your past results.');
      })
      .catch(() => setError('Could not load your past results.'));
  }, []);

  const titles = results?.filter((r) => r.place === 1).length ?? 0;
  const podiums = results?.filter((r) => r.place !== null && r.place <= 3).length ?? 0;
  const played = results?.reduce((n, r) => n + r.played, 0) ?? 0;
  const won = results?.reduce((n, r) => n + r.won, 0) ?? 0;

  return (
    <section aria-labelledby="past-rooms-title">
      <div className="flex flex-wrap items-end justify-between gap-2 pb-4 border-b border-arena-cardBorder">
        <div>
          <p className="kicker mb-1">Achievements</p>
          <h2 id="past-rooms-title" className="font-display text-4xl leading-[0.9] tracking-wide text-ink">
            Past rooms
          </h2>
        </div>
        <p className="text-[11px] text-arena-muted text-right max-w-[16rem]">
          Your finish in every room you played to the end. Kept even after a room is closed.
        </p>
      </div>

      {error ? (
        <p className="mt-6 text-sm text-arena-muted">{error}</p>
      ) : results === null ? (
        <div className="mt-8 flex justify-center">
          <Spinner className="w-6 h-6 text-arena-muted animate-spin" />
        </div>
      ) : results.length === 0 ? (
        <p className="mt-6 text-sm text-arena-muted">
          No finished rooms yet. When a room&apos;s tournament ends, your result is saved here.
        </p>
      ) : (
        <>
          <StatStrip
            className="mt-6"
            stats={[
              { label: 'Rooms', value: results.length },
              { label: 'Titles', value: titles, accent: titles > 0 },
              { label: 'Podiums', value: podiums },
              { label: 'Win rate', value: played ? `${Math.round((won / played) * 100)}%` : '–' },
            ]}
          />
          <ul className="ledger mt-6 border-y border-hairline-soft">
            {results.map((r) => (
              <li key={r.id} className="py-4 flex gap-4">
                <TeamCrest name={r.teamName} size={40} className="shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <div className="min-w-0">
                      <p className="font-cond font-bold text-base uppercase tracking-[0.06em] text-ink truncate">{r.teamName}</p>
                      <p className="text-xs text-arena-muted">
                        {r.roomName} · #{r.roomCode} · {FORMAT[r.format] ?? r.format} ·{' '}
                        {new Date(r.finishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                    </div>
                    <FinishBadge r={r} />
                  </div>
                  <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-charcoal">
                    {r.place !== null && (
                      <div>
                        <dt className="inline text-arena-muted">Place </dt>
                        <dd className="inline font-semibold">
                          {r.place} of {r.teamCount}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="inline text-arena-muted">W-D-L </dt>
                      <dd className="inline font-semibold">
                        {r.won}-{r.drawn}-{r.lost}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline text-arena-muted">Goals </dt>
                      <dd className="inline font-semibold">
                        {r.goalsFor}-{r.goalsAgainst}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline text-arena-muted">Spent </dt>
                      <dd className="inline font-semibold">
                        {money(r.spent)} · {r.squadSize} players
                      </dd>
                    </div>
                    {r.bestSigning && r.bestSigningPrice !== null && (
                      <div>
                        <dt className="inline text-arena-muted">Best signing </dt>
                        <dd className="inline font-semibold">
                          {r.bestSigning} ({money(r.bestSigningPrice)})
                        </dd>
                      </div>
                    )}
                    {r.topScorer && (
                      <div>
                        <dt className="inline text-arena-muted">Top scorer </dt>
                        <dd className="inline font-semibold">
                          {r.topScorer} ({r.topScorerGoals})
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
