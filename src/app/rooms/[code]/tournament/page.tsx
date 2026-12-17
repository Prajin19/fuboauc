'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Close, Alert, Ball, Boot, Star, Trophy, Glove, Card, Clock } from '@/components/icons';
import { Masthead } from '@/components/ui/Masthead';
import { StatStrip } from '@/components/ui/StatStrip';
import { Tabs } from '@/components/ui/Tabs';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { ScrollStrip } from '@/components/common/ScrollStrip';
import { getSocketClient } from '@/lib/socket-client';
import { PhaseBannerView, useRoomPhase } from '@/components/common/PhaseBanner';
import { MatchReplayPlayer } from '@/components/match/MatchReplayPlayer';
import {
  TournamentSnapshot,
  MatchDetailItem,
  StandingRow,
} from '@/modules/tournament/types';
import type { LiveMatchItem, MatchReplay } from '@/modules/simulation/replay-types';

export default function TournamentArenaPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params?.code as string)?.toUpperCase();

  const [snapshot, setSnapshot] = useState<TournamentSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'standings' | 'fixtures' | 'bracket'>('fixtures');
  const [selectedRoundFilter, setSelectedRoundFilter] = useState<string>('all');
  const [selectedMatch, setSelectedMatch] = useState<MatchDetailItem | null>(null);
  const [showTrophyModal, setShowTrophyModal] = useState(false);
  // The winner is shown last: when the server announces it after the final result, or at
  // once when the page opens on a tournament that has already finished.
  const [winnerRevealed, setWinnerRevealed] = useState(false);
  // The result revealed most recently (highlighted in the list).
  const [latestMatchId, setLatestMatchId] = useState<string | null>(null);
  const [room, setRoom] = useState<any>(null);
  // The match on screen: the live one, kept after its full time until the next kicks off.
  const [current, setCurrent] = useState<{ live: LiveMatchItem; receivedAt: number } | null>(null);
  // Match Center: the selected finished match's replay (null for matches saved before replays).
  const [detail, setDetail] = useState<{ id: string; replay: MatchReplay | null; loading: boolean } | null>(null);

  const adoptLive = (live: LiveMatchItem | null | undefined) => {
    if (!live) return;
    setCurrent((prev) => (prev && prev.live.matchId === live.matchId ? prev : { live, receivedAt: Date.now() }));
  };

  // 1. Fetch Tournament Data & Room
  const fetchData = async () => {
    try {
      const [tourneyRes, roomRes] = await Promise.all([
        fetch(`/api/rooms/${code}/tournament`),
        fetch(`/api/rooms/${code}`),
      ]);

      if (tourneyRes.ok) {
        const tData = await tourneyRes.json();
        setSnapshot(tData);
        adoptLive(tData?.live);
        if (tData?.status === 'COMPLETED') setWinnerRevealed(true);
      }
      if (roomRes.ok) {
        const rmData = await roomRes.json();
        setRoom(rmData.room);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load tournament data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();

    // Socket listeners for real-time live match updates
    const socket = getSocketClient();
    if (socket) {
      // Join again after a reconnect: the join answers with the current state, so matches
      // played while disconnected show up.
      const joinTournament = () => socket.emit('tournament:join-room', { roomCode: code });
      joinTournament();
      socket.on('connect', joinTournament);

      socket.on('tournament:snapshot', (data: TournamentSnapshot) => {
        setSnapshot(data);
        adoptLive(data?.live);
        if (data?.status === 'COMPLETED') setWinnerRevealed(true);
      });

      socket.on('tournament:updated', (data: TournamentSnapshot) => {
        setSnapshot(data);
        adoptLive(data?.live);
      });

      // One match at a time, in play order: it kicks off and everyone watches it...
      socket.on('tournament:match-started', ({ live }: { live: LiveMatchItem }) => {
        adoptLive(live);
      });

      // ...then, at full time, its result and the updated table.
      socket.on('tournament:match-simulated', ({ match, snapshot: newSnapshot }: any) => {
        setSnapshot(newSnapshot);
        if (match?.id) setLatestMatchId(match.id);
      });

      // The winner, announced after the last result.
      socket.on('tournament:completed', (data: TournamentSnapshot) => {
        setSnapshot(data);
        setWinnerRevealed(true);
        setShowTrophyModal(true);
      });

      return () => {
        socket.off('connect', joinTournament);
        socket.off('tournament:snapshot');
        socket.off('tournament:updated');
        socket.off('tournament:match-started');
        socket.off('tournament:match-simulated');
        socket.off('tournament:completed');
      };
    }
  }, [code]);

  // The tournament starts and plays on its own (server-driven); the page follows it.
  // Once loaded it tells the server this team has arrived: the first match waits for the managers.
  const { phase, remainingSeconds, arrivals } = useRoomPhase(code, snapshot?.roomId ?? room?.id, {
    pagePhases: ['SIMULATION', 'DONE'],
    loaded: !loading && Boolean(snapshot),
  });

  // Match Center: load the finished match's replay.
  useEffect(() => {
    if (!selectedMatch) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetail({ id: selectedMatch.id, replay: null, loading: true });
    fetch(`/api/rooms/${code}/tournament/matches/${selectedMatch.id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setDetail({ id: selectedMatch.id, replay: data?.match?.replay ?? null, loading: false });
      })
      .catch(() => {
        if (!cancelled) setDetail({ id: selectedMatch.id, replay: null, loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMatch, code]);

  // The match on screen is live until the snapshot shows it saved (full time).
  const currentSaved = current ? snapshot?.matches.find((m) => m.id === current.live.matchId && m.status === 'SIMULATED') : undefined;
  const liveMatchId = current && !currentSaved ? current.live.matchId : null;

  // Filter matches
  const filteredMatches = useMemo(() => {
    if (!snapshot) return [];
    if (selectedRoundFilter === 'all') return snapshot.matches;
    return snapshot.matches.filter((m) => m.roundNumber.toString() === selectedRoundFilter);
  }, [snapshot, selectedRoundFilter]);

  const uniqueRounds = useMemo(() => {
    if (!snapshot) return [];
    const rounds = Array.from(new Set(snapshot.matches.map((m) => m.roundNumber)));
    return rounds.sort((a, b) => a - b);
  }, [snapshot]);

  if (loading) {
    return (
      <div className="min-h-screen bg-arena-dark flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-arena-gold border-t-transparent rounded-full animate-spin" />
          <p className="text-arena-muted text-sm font-semibold tracking-wide">
            Loading Tournament Arena...
          </p>
        </div>
      </div>
    );
  }

  const isCompleted = snapshot?.status === 'COMPLETED';
  const isInProgress = snapshot?.status === 'IN_PROGRESS';
  const isNotStarted = !snapshot || snapshot.status === 'NOT_STARTED';

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Navigation Bar + Tournament Header: the competition's masthead */}
      <Masthead
        tone="pitch"
        back={{ href: `/rooms/${code}`, label: 'Back to Room Lobby' }}
        kicker={
          <span className="flex items-center gap-3 flex-wrap">
            <span>Format: {snapshot?.format?.replace('_', ' ') ?? 'LEAGUE PLAYOFF'}</span>
            <span
              className={`px-2 py-0.5 rounded-full ${
                isCompleted
                  ? 'bg-white text-ink'
                  : isInProgress
                  ? 'bg-arena-green text-white animate-pulse'
                  : 'border border-white/30 text-white/70'
              }`}
            >
              {snapshot?.status ?? 'NOT STARTED'}
            </span>
          </span>
        }
        title="Tournament Arena"
        subtitle="The ultimate championship battleground. Formations, chemistry, and individual player ratings collide on the pitch to decide the champion."
        aside={
          /* Progress Counter */
          isInProgress && (
            <StatStrip
              dark
              className="min-w-[280px]"
              stats={[
                { label: 'Current Round', value: `${snapshot.currentRound} / ${snapshot.totalRounds}` },
                {
                  label: 'Matches Played',
                  value: `${snapshot.matches.filter((m) => m.status === 'SIMULATED').length} / ${snapshot.matches.length}`,
                  accent: true,
                },
              ]}
            />
          )
        }
      />
      <PhaseBannerView code={code} phase={phase} remainingSeconds={remainingSeconds} arrivals={arrivals} pagePhases={['SIMULATION', 'DONE']} />

      <div className="max-w-7xl mx-auto space-y-6 p-4 md:p-8">
        {/* Finished without a tournament: fewer than two teams could field a legal eleven. */}
        {phase?.phase === 'DONE' && snapshot?.status === 'NOT_STARTED' && (
          <div className="border-l-4 border-ink bg-arena-surface px-4 py-3 text-sm text-arena-muted">
            No tournament was played: fewer than two teams could field a legal eleven when squad submission ended.
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="px-4 py-3 border-l-4 border-arena-rose bg-arena-rose/5 text-arena-rose text-sm flex items-center gap-3">
            <Alert className="w-5 h-5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* The match being played, shown to everyone at once; it stays after full time until the next one */}
        {current && (
          <div className="space-y-2">
            <SectionTitle
              title={liveMatchId ? 'Now Playing' : 'Full Time'}
              meta={
                !liveMatchId && isInProgress
                  ? 'The next match kicks off in a moment'
                  : `${current.live.homeTeamName} v ${current.live.awayTeamName}`
              }
              className="!mb-0"
            />
            <MatchReplayPlayer
              key={current.live.matchId}
              replay={current.live.replay}
              stage={current.live.stage}
              roundNumber={current.live.roundNumber}
              live={{ elapsedMs: current.live.elapsedMs, receivedAt: current.receivedAt }}
              reportText={currentSaved?.reportText ?? null}
            />
          </div>
        )}

        {/* Tab Navigation */}
        <Tabs
          label="Tournament sections"
          value={activeTab}
          onChange={setActiveTab}
          items={[
            { id: 'standings', label: 'Standings & Stats' },
            { id: 'fixtures', label: 'Fixtures & Results', count: snapshot?.matches.length ?? 0 },
            ...(snapshot?.format === 'KNOCKOUT' || snapshot?.format === 'LEAGUE_PLAYOFF'
              ? [{ id: 'bracket' as const, label: 'Knockout Bracket' }]
              : []),
          ]}
        />

        {/* TAB 1: STANDINGS & LEADERBOARDS */}
        {activeTab === 'standings' && (
          <div className="space-y-10">
            {/* Standings Table */}
            <div>
              <SectionTitle title="Official League Table" meta="3 Pts Win • 1 Pt Draw" className="!mb-0" />

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="kicker">
                    <tr className="border-b border-hairline-soft">
                      <th className="py-3 px-3 text-center w-12 font-semibold">Pos</th>
                      <th className="py-3 px-3 font-semibold">Club</th>
                      <th className="py-3 px-3 text-center font-semibold">P</th>
                      <th className="py-3 px-3 text-center font-semibold">W</th>
                      <th className="py-3 px-3 text-center font-semibold">D</th>
                      <th className="py-3 px-3 text-center font-semibold">L</th>
                      <th className="py-3 px-3 text-center font-semibold hidden sm:table-cell">GF</th>
                      <th className="py-3 px-3 text-center font-semibold hidden sm:table-cell">GA</th>
                      <th className="py-3 px-3 text-center font-semibold">GD</th>
                      <th className="py-3 px-4 text-center font-bold !text-ink">PTS</th>
                      <th className="py-3 px-4 text-center font-semibold">Form</th>
                    </tr>
                  </thead>
                  <tbody className="font-cond text-base">
                    {snapshot?.standings && snapshot.standings.length > 0 ? (
                      snapshot.standings.map((team, idx) => (
                        <tr
                          key={team.teamId}
                          className={`border-b border-hairline-soft hover:bg-arena-surface/60 transition-colors ${
                            idx === 0 ? 'bg-mint' : ''
                          }`}
                        >
                          <td
                            className={`py-3 px-3 text-center border-l-4 ${
                              idx === 0 ? 'border-arena-green' : idx < 4 ? 'border-ink' : 'border-transparent'
                            }`}
                          >
                            <span className={`font-display text-2xl leading-none ${idx === 0 ? 'text-arena-green' : idx < 4 ? 'text-ink' : 'text-arena-muted'}`}>
                              {team.rank}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <span className="flex items-center gap-3 font-sans text-sm font-semibold text-ink">
                              {team.badge ? (
                                <span className="w-7 h-7 bg-arena-surface flex items-center justify-center text-[11px] font-black">
                                  {team.badge}
                                </span>
                              ) : (
                                <TeamCrest name={team.teamName} size={24} />
                              )}
                              <span>{team.teamName}</span>
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center">{team.played}</td>
                          <td className="py-3 px-3 text-center text-arena-green font-semibold">
                            {team.won}
                          </td>
                          <td className="py-3 px-3 text-center text-arena-muted">
                            {team.drawn}
                          </td>
                          <td className="py-3 px-3 text-center text-arena-rose">
                            {team.lost}
                          </td>
                          <td className="py-3 px-3 text-center hidden sm:table-cell">{team.goalsFor}</td>
                          <td className="py-3 px-3 text-center hidden sm:table-cell">{team.goalsAgainst}</td>
                          <td
                            className={`py-3 px-3 text-center font-bold ${
                              team.goalDifference > 0
                                ? 'text-arena-green'
                                : team.goalDifference < 0
                                ? 'text-arena-rose'
                                : 'text-arena-muted'
                            }`}
                          >
                            {team.goalDifference > 0 ? `+${team.goalDifference}` : team.goalDifference}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className="font-display text-2xl leading-none text-ink">{team.points}</span>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-1">
                              {team.form.length > 0 ? (
                                team.form.map((f, fIdx) => (
                                  <span
                                    key={fIdx}
                                    className={`w-5 h-5 text-[11px] font-bold flex items-center justify-center ${
                                      f === 'W'
                                        ? 'bg-arena-green text-white'
                                        : f === 'D'
                                        ? 'bg-hairline text-ink'
                                        : 'bg-arena-rose text-white'
                                    }`}
                                  >
                                    {f}
                                  </span>
                                ))
                              ) : (
                                <span className="text-[11px] text-arena-muted">-</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={11} className="py-10 text-center text-arena-muted font-sans text-sm dot-grid">
                          No matches played yet. Standings will populate as matches are simulated.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Individual Leaderboards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Golden Boot */}
              <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
                  <Ball className="w-4 h-4 text-arena-gold" />
                  <h4 className="text-xs font-black uppercase tracking-[0.12em] font-cond text-ink">
                    Golden Boot (Top Scorers)
                  </h4>
                </div>
                {snapshot?.topScorers && snapshot.topScorers.length > 0 ? (
                  <div className="space-y-2.5">
                    {snapshot.topScorers.map((s, idx) => (
                      <div
                        key={s.playerId}
                        className="flex items-center justify-between p-2 rounded-xl bg-arena-surface/40 border border-arena-cardBorder/40"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-5 font-cond font-bold text-xs text-arena-muted text-center">
                            #{idx + 1}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-ink block">
                              {s.playerName}
                            </span>
                            <span className="text-[10px] text-arena-muted">{s.teamName}</span>
                          </div>
                        </div>
                        <span className="text-sm font-black text-arena-gold font-cond">
                          {s.count}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-arena-muted text-center py-4">No goals recorded yet.</p>
                )}
              </div>

              {/* Top Playmakers */}
              <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
                  <Boot className="w-4 h-4 text-arena-cyan" />
                  <h4 className="text-xs font-black uppercase tracking-[0.12em] font-cond text-ink">
                    Top Playmakers (Assists)
                  </h4>
                </div>
                {snapshot?.topAssists && snapshot.topAssists.length > 0 ? (
                  <div className="space-y-2.5">
                    {snapshot.topAssists.map((a, idx) => (
                      <div
                        key={a.playerId}
                        className="flex items-center justify-between p-2 rounded-xl bg-arena-surface/40 border border-arena-cardBorder/40"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-5 font-cond font-bold text-xs text-arena-muted text-center">
                            #{idx + 1}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-ink block">
                              {a.playerName}
                            </span>
                            <span className="text-[10px] text-arena-muted">{a.teamName}</span>
                          </div>
                        </div>
                        <span className="text-sm font-black text-arena-cyan font-cond">
                          {a.count}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-arena-muted text-center py-4">No assists recorded yet.</p>
                )}
              </div>

              {/* Tournament MVPs */}
              <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2 border-b border-arena-cardBorder/60 pb-3">
                  <Star className="w-4 h-4 text-arena-gold fill-current" />
                  <h4 className="text-xs font-black uppercase tracking-[0.12em] font-cond text-ink">
                    Tournament MVP Awards
                  </h4>
                </div>
                {snapshot?.topRated && snapshot.topRated.length > 0 ? (
                  <div className="space-y-2.5">
                    {snapshot.topRated.map((m, idx) => (
                      <div
                        key={m.playerId}
                        className="flex items-center justify-between p-2 rounded-xl bg-arena-surface/40 border border-arena-cardBorder/40"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-5 font-cond font-bold text-xs text-arena-muted text-center">
                            #{idx + 1}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-ink block">
                              {m.playerName}
                            </span>
                            <span className="text-[10px] text-arena-muted">{m.teamName}</span>
                          </div>
                        </div>
                        <span className="text-sm font-black text-arena-gold font-cond">
                          {m.count}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-arena-muted text-center py-4">No awards recorded yet.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: FIXTURES & RESULTS */}
        {activeTab === 'fixtures' && (
          <div className="space-y-5">
            {/* Round Filter Tabs */}
            {uniqueRounds.length > 0 && (
              <ScrollStrip label="Rounds" innerClassName="gap-2 pb-2">
                <button
                  onClick={() => setSelectedRoundFilter('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-[0.12em] font-cond transition-all ${
                    selectedRoundFilter === 'all'
                      ? 'bg-arena-gold text-arena-dark'
                      : 'bg-arena-surface text-arena-muted hover:text-ink'
                  }`}
                >
                  All Fixtures
                </button>
                {uniqueRounds.map((r) => (
                  <button
                    key={r}
                    onClick={() => setSelectedRoundFilter(r.toString())}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-[0.12em] font-cond transition-all ${
                      selectedRoundFilter === r.toString()
                        ? 'bg-arena-gold text-arena-dark'
                        : 'bg-arena-surface text-arena-muted hover:text-ink'
                    }`}
                  >
                    Round {r}
                  </button>
                ))}
              </ScrollStrip>
            )}

            {/* Matches List */}
            {filteredMatches.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredMatches.map((m) => {
                  const isSimulated = m.status === 'SIMULATED';
                  const isLive = m.id === liveMatchId;
                  return (
                    <div
                      key={m.id}
                      className={`bg-canvas border p-4 transition-colors space-y-3 lift ${
                        isLive
                          ? 'border-arena-rose border-l-4'
                          : m.id === latestMatchId
                          ? 'border-arena-green border-l-4'
                          : 'border-hairline-soft hover:border-ink'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-arena-muted border-b border-arena-cardBorder/40 pb-2">
                        <span className="font-cond uppercase font-bold tracking-[0.12em] text-ink">
                          {m.stage.replace('_', ' ')} • Match #{m.matchOrder}
                        </span>
                        <span
                          className={`font-bold px-2 py-0.5 rounded-full text-[10px] ${
                            isLive
                              ? 'bg-arena-rose text-white font-cond tracking-[0.12em] animate-pulse'
                              : isSimulated
                              ? 'bg-ink text-white font-cond tracking-[0.12em]'
                              : 'border border-hairline-soft text-arena-muted font-cond tracking-[0.12em]'
                          }`}
                        >
                          {isLive ? 'LIVE' : m.id === latestMatchId ? 'JUST PLAYED' : isSimulated ? 'FT' : 'SCHEDULED'}
                        </span>
                      </div>

                      {/* Teams and Score */}
                      <div className="grid grid-cols-5 items-center gap-2">
                        {/* Home Team */}
                        <div className="col-span-2 text-right">
                          <span
                            className={`flex items-center justify-end gap-2 text-sm block truncate ${
                              isSimulated && m.homeScore > m.awayScore ? 'font-bold text-ink' : 'font-medium text-arena-muted'
                            }`}
                          >
                            <span className="truncate">{m.homeTeamName}</span>
                            <TeamCrest name={m.homeTeamName} size={22} />
                          </span>
                        </div>

                        {/* Score Box */}
                        <div className="col-span-1 text-center">
                          {isSimulated ? (
                            <div className="px-3 py-1.5 bg-ink inline-block">
                              <span className="font-display text-3xl leading-none tracking-wide text-white">
                                {m.homeScore} - {m.awayScore}
                              </span>
                              {m.homePenaltyScore !== null && m.awayPenaltyScore !== null && (
                                <span className="block text-[11px] text-white/60 font-cond">
                                  ({m.homePenaltyScore}-{m.awayPenaltyScore} pen)
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs font-cond text-arena-muted font-bold">vs</span>
                          )}
                        </div>

                        {/* Away Team */}
                        <div className="col-span-2 text-left">
                          <span
                            className={`flex items-center gap-2 text-sm block truncate ${
                              isSimulated && m.awayScore > m.homeScore ? 'font-bold text-ink' : 'font-medium text-arena-muted'
                            }`}
                          >
                            <TeamCrest name={m.awayTeamName} size={22} />
                            <span className="truncate">{m.awayTeamName}</span>
                          </span>
                        </div>
                      </div>

                      {/* Footer Actions */}
                      <div className="flex items-center justify-between pt-2 border-t border-arena-cardBorder/40">
                        {m.mvpPlayerName ? (
                          <span className="text-[10px] text-arena-gold flex items-center gap-1">
                            <Star className="w-3 h-3 fill-current" />
                            <span>MVP: {m.mvpPlayerName}</span>
                          </span>
                        ) : (
                          <span className="text-[10px] text-arena-muted">Round {m.roundNumber}</span>
                        )}

                        <div className="flex items-center gap-2">
                          {isSimulated && (
                            <button
                              onClick={() => setSelectedMatch(m)}
                              className="px-3 py-1 rounded-full bg-arena-surface hover:bg-arena-cardBorder text-[11px] font-bold text-ink uppercase tracking-[0.12em] font-cond transition-all"
                            >
                              Match Center
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-12 text-center text-arena-muted">
                No fixtures scheduled yet. Initialize the tournament to generate matchups.
              </div>
            )}
          </div>
        )}

        {/* TAB 3: KNOCKOUT BRACKET */}
        {activeTab === 'bracket' && (
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 overflow-x-auto">
            {snapshot?.bracket && snapshot.bracket.length > 0 ? (
              <div className="flex items-start gap-8 min-w-[700px] justify-around">
                {snapshot.bracket.map((round) => (
                  <div key={round.stage} className="flex-1 space-y-4">
                    <div className="text-center border-b border-arena-cardBorder pb-2">
                      <h4 className="text-xs font-black uppercase tracking-[0.12em] font-cond text-arena-gold">
                        {round.roundName}
                      </h4>
                    </div>

                    <div className="space-y-4">
                      {round.matches.map((m) => (
                        <div
                          key={m.matchId}
                          onClick={() => {
                            const full = snapshot.matches.find((x) => x.id === m.matchId);
                            if (full && full.status === 'SIMULATED') setSelectedMatch(full);
                          }}
                          className={`p-3 rounded-xl border transition-all cursor-pointer ${
                            m.status === 'SIMULATED'
                              ? 'bg-arena-surface/60 border-arena-cardBorder hover:border-arena-gold/60'
                              : 'bg-arena-dark/40 border-arena-cardBorder/40'
                          }`}
                        >
                          {/* Home */}
                          <div
                            className={`flex items-center justify-between text-xs py-1 ${
                              m.homeTeam.isWinner ? 'font-bold text-arena-gold' : 'text-ink'
                            }`}
                          >
                            <span className="truncate">{m.homeTeam.name}</span>
                            <span className="font-cond font-bold">
                              {m.status === 'SIMULATED' ? m.homeTeam.score : '-'}
                            </span>
                          </div>

                          <div className="h-px bg-arena-cardBorder/40 my-1" />

                          {/* Away */}
                          <div
                            className={`flex items-center justify-between text-xs py-1 ${
                              m.awayTeam.isWinner ? 'font-bold text-arena-gold' : 'text-ink'
                            }`}
                          >
                            <span className="truncate">{m.awayTeam.name}</span>
                            <span className="font-cond font-bold">
                              {m.status === 'SIMULATED' ? m.awayTeam.score : '-'}
                            </span>
                          </div>

                          {m.status === 'SIMULATED' && m.homeTeam.penaltyScore !== null && (
                            <span className="text-[10px] text-arena-muted block text-center font-cond mt-1">
                              ({m.homeTeam.penaltyScore}-{m.awayTeam.penaltyScore} pens)
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-arena-muted">
                Knockout bracket will render once knockout fixtures or playoffs are scheduled.
              </div>
            )}
          </div>
        )}
      {/* Champion, shown last: after the final result, once the winner is announced */}
      {isCompleted && winnerRevealed && snapshot?.championTeamName && (
          <div className="mt-6 p-4 rounded-xl bg-arena-gold/20 border border-arena-gold/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-arena-gold/20 border border-arena-gold flex items-center justify-center text-arena-gold shadow-gold-glow">
                <Trophy className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-extrabold tracking-widest text-arena-gold block">
                  Official Champion Crowned
                </span>
                <h3 className="text-lg font-black text-ink font-display">
                  {snapshot.championTeamName}
                </h3>
              </div>
            </div>
            <button
              onClick={() => setShowTrophyModal(true)}
              className="px-4 py-2.5 rounded-full bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-[0.12em] font-cond hover:opacity-80 transition-all shadow-gold-glow flex items-center justify-center gap-1.5"
            >
              <span>Celebration Ceremony</span>
            </button>
          </div>
        )}
      </div>

      {/* MATCH CENTER MODAL: the replay, or (matches saved before replays) the result and events */}
      {selectedMatch && detail?.id === selectedMatch.id && !detail.loading && detail.replay && (
        <div className="fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Match Center">
          <div className="bg-canvas max-w-6xl w-full max-h-[94vh] overflow-y-auto">
            <div className="sticky top-0 z-20 flex items-center justify-between px-4 py-2 bg-canvas border-b border-hairline-soft">
              <span className="kicker">Match Center</span>
              <button
                onClick={() => setSelectedMatch(null)}
                aria-label="Close"
                className="p-2 rounded-full bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-ink"
              >
                <Close className="w-5 h-5" />
              </button>
            </div>
            <MatchReplayPlayer
              replay={detail.replay}
              stage={selectedMatch.stage}
              roundNumber={selectedMatch.roundNumber}
              reportText={selectedMatch.reportText ?? null}
            />
          </div>
        </div>
      )}
      {selectedMatch && detail?.id === selectedMatch.id && detail.loading && (
        <div className="fixed inset-0 z-50 bg-ink/80 flex items-center justify-center" role="status">
          <div className="w-10 h-10 border-4 border-arena-gold border-t-transparent rounded-full animate-spin" />
          <span className="sr-only">Loading the match</span>
        </div>
      )}
      {selectedMatch && detail?.id === selectedMatch.id && !detail.loading && !detail.replay && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-6 relative shadow-2xl">
            <button
              onClick={() => setSelectedMatch(null)}
                aria-label="Close"
              className="absolute top-4 right-4 p-2 rounded-full bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-ink"
            >
              <Close className="w-5 h-5" />
            </button>

            {/* Scoreboard Header */}
            <div className="text-center space-y-3 pt-2">
              <span className="text-[11px] uppercase font-bold text-arena-gold font-cond tracking-widest">
                {selectedMatch.stage.replace('_', ' ')} • FULL TIME
              </span>
              <div className="flex items-center justify-center gap-6">
                <div className="flex-1 text-right">
                  <h3 className="text-lg font-black text-ink">{selectedMatch.homeTeamName}</h3>
                </div>
                <div className="px-5 py-2 rounded-xl bg-arena-dark border border-arena-cardBorder">
                  <span className="text-3xl font-black font-cond text-ink">
                    {selectedMatch.homeScore} - {selectedMatch.awayScore}
                  </span>
                  {selectedMatch.homePenaltyScore !== null && (
                    <span className="block text-[11px] text-arena-muted font-cond">
                      ({selectedMatch.homePenaltyScore}-{selectedMatch.awayPenaltyScore} pens)
                    </span>
                  )}
                </div>
                <div className="flex-1 text-left">
                  <h3 className="text-lg font-black text-ink">{selectedMatch.awayTeamName}</h3>
                </div>
              </div>
            </div>

            {/* Match Statistics Bars */}
            {selectedMatch.statistics && (
              <div className="bg-arena-dark/60 rounded-xl p-4 border border-arena-cardBorder/60 space-y-3">
                <h4 className="text-[11px] font-bold uppercase tracking-[0.12em] font-cond text-arena-muted text-center">
                  Match Statistics
                </h4>

                {/* Possession Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-cond font-bold">
                    <span>{selectedMatch.statistics.homePossession}%</span>
                    <span className="text-[10px] text-arena-muted uppercase font-sans">Possession</span>
                    <span>{selectedMatch.statistics.awayPossession}%</span>
                  </div>
                  <div className="h-2 w-full bg-arena-surface rounded-full overflow-hidden flex">
                    <div
                      className="bg-arena-cyan h-full transition-all"
                      style={{ width: `${selectedMatch.statistics.homePossession}%` }}
                    />
                    <div
                      className="bg-arena-gold h-full transition-all"
                      style={{ width: `${selectedMatch.statistics.awayPossession}%` }}
                    />
                  </div>
                </div>

                {/* Shots & Saves Stat Lines */}
                <div className="grid grid-cols-3 text-xs font-cond text-center pt-2 divide-x divide-arena-cardBorder/40">
                  <div>
                    <span className="text-ink font-bold">{selectedMatch.statistics.homeShots}</span>
                    <span className="block text-[10px] text-arena-muted font-sans uppercase">Shots</span>
                    <span className="text-ink font-bold">{selectedMatch.statistics.awayShots}</span>
                  </div>
                  <div>
                    <span className="text-ink font-bold">
                      {selectedMatch.statistics.homeShotsOnTarget}
                    </span>
                    <span className="block text-[10px] text-arena-muted font-sans uppercase">
                      On Target
                    </span>
                    <span className="text-ink font-bold">
                      {selectedMatch.statistics.awayShotsOnTarget}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink font-bold">{selectedMatch.statistics.homeSaves}</span>
                    <span className="block text-[10px] text-arena-muted font-sans uppercase">Saves</span>
                    <span className="text-ink font-bold">{selectedMatch.statistics.awaySaves}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Match Events Timeline */}
            <div className="space-y-3">
              <h4 className="text-[11px] font-bold uppercase tracking-[0.12em] font-cond text-arena-muted">
                Match Timeline & Events
              </h4>
              <div className="space-y-2 max-h-60 overflow-y-auto pr-2">
                {selectedMatch.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start gap-2.5 p-2 rounded-lg bg-arena-surface/40 border border-arena-cardBorder/40 text-xs"
                  >
                    <span className="font-cond font-bold text-arena-gold w-8 flex-shrink-0">
                      {ev.minute}&apos;
                    </span>
                    <span className="flex-shrink-0 text-ink">
                      {ev.eventType === 'GOAL' || ev.eventType === 'PENALTY_GOAL' ? (
                        <Ball className="w-4 h-4" />
                      ) : ev.eventType === 'SAVE' ? (
                        <Glove className="w-4 h-4" />
                      ) : ev.eventType === 'YELLOW_CARD' ? (
                        <Card className="w-4 h-4 text-[#f5c400]" />
                      ) : ev.eventType === 'RED_CARD' ? (
                        <Card className="w-4 h-4 text-arena-rose" />
                      ) : (
                        <Clock className="w-4 h-4 text-arena-muted" />
                      )}
                    </span>
                    <div className="flex-1">
                      <span className="text-ink">{ev.description}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Match Narrative Report */}
            {selectedMatch.reportText && (
              <div className="p-4 rounded-xl bg-arena-surface/40 border border-arena-cardBorder/60 space-y-2">
                <div className="flex items-center gap-1.5 text-arena-gold text-xs font-bold uppercase tracking-[0.12em] font-cond">
                  <span>Official Match Report</span>
                </div>
                <p className="text-xs text-arena-muted leading-relaxed whitespace-pre-line">
                  {selectedMatch.reportText}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CHAMPIONSHIP CELEBRATION MODAL */}
      {showTrophyModal && snapshot?.championTeamName && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-arena-card border-2 border-arena-gold rounded-3xl max-w-lg w-full p-8 text-center space-y-6 relative shadow-gold-glow">
            <button
              onClick={() => setShowTrophyModal(false)}
              aria-label="Close"
              className="absolute top-4 right-4 p-2 rounded-full bg-arena-surface text-arena-muted hover:text-ink"
            >
              <Close className="w-5 h-5" />
            </button>

            <div className="w-24 h-24 rounded-full bg-arena-gold/20 border-2 border-arena-gold mx-auto flex items-center justify-center text-arena-gold shadow-gold-glow animate-bounce">
              <Trophy className="w-12 h-12" />
            </div>

            <div className="space-y-1">
              <span className="text-xs font-extrabold uppercase tracking-widest text-arena-gold block">
                Tournament Champions
              </span>
              <h2 className="text-3xl font-black text-ink font-display">
                {snapshot.championTeamName}
              </h2>
            </div>

            <p className="text-xs text-arena-muted max-w-sm mx-auto">
              After an exhilarating campaign of tactical battles and auction masterclasses,{' '}
              <strong className="text-ink">{snapshot.championTeamName}</strong> lifts the coveted
              Fantasy Football Auction Arena Trophy!
            </p>

            <div className="pt-2">
              <button
                onClick={() => setShowTrophyModal(false)}
                className="w-full py-3 rounded-full bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-[0.12em] font-cond hover:opacity-80 transition-all shadow-gold-glow"
              >
                Honor The Champions
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
