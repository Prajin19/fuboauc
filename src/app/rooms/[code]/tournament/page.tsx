'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Trophy,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Clock,
  ChevronRight,
  Flame,
  ArrowLeft,
  Users,
  Star,
  Activity,
  Award,
  Layers,
  BarChart2,
  FileText,
  X,
  Sparkles,
} from 'lucide-react';
import { getSocketClient } from '@/lib/socket-client';
import { PhaseBannerView, useRoomPhase } from '@/components/common/PhaseBanner';
import {
  TournamentSnapshot,
  MatchDetailItem,
  StandingRow,
} from '@/modules/tournament/types';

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
        if (data?.status === 'COMPLETED') setWinnerRevealed(true);
      });

      socket.on('tournament:updated', (data: TournamentSnapshot) => {
        setSnapshot(data);
      });

      // One match at a time, in play order: its result, then the updated table.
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
        socket.off('tournament:match-simulated');
        socket.off('tournament:completed');
      };
    }
  }, [code]);

  // The tournament starts and plays on its own (server-driven); the page follows it.
  const { phase, remainingSeconds } = useRoomPhase(code, snapshot?.roomId ?? room?.id);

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
    <div className="min-h-screen bg-arena-dark text-white p-4 md:p-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Navigation Bar */}
        <div className="flex items-center justify-between">
          <Link
            href={`/rooms/${code}`}
            className="flex items-center gap-2 text-arena-muted hover:text-white transition-colors text-sm font-semibold"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Room Lobby</span>
          </Link>
          <div className="flex items-center gap-3">
            <span className="text-xs uppercase font-bold text-arena-muted">Format:</span>
            <span className="px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase bg-arena-surface border border-arena-cardBorder text-arena-cyan">
              {snapshot?.format?.replace('_', ' ') ?? 'LEAGUE PLAYOFF'}
            </span>
          </div>
        </div>

        <PhaseBannerView code={code} phase={phase} remainingSeconds={remainingSeconds} pagePhases={['SIMULATION', 'DONE']} />

        {/* Finished without a tournament: fewer than two teams could field a legal eleven. */}
        {phase?.phase === 'DONE' && snapshot?.status === 'NOT_STARTED' && (
          <div className="rounded-xl border border-arena-cardBorder bg-arena-card px-4 py-3 text-sm text-arena-muted">
            No tournament was played: fewer than two teams could field a legal eleven when squad submission ended.
          </div>
        )}

        {/* Tournament Header */}
        <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-6 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-96 h-96 bg-arena-gold/5 rounded-full blur-3xl -mr-20 -mt-20 pointer-events-none" />

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <h1 className="text-2xl md:text-3xl font-black font-display tracking-tight text-white flex items-center gap-2">
                  <Trophy className="w-7 h-7 text-arena-gold" />
                  <span>Tournament Arena</span>
                </h1>
                <span
                  className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    isCompleted
                      ? 'bg-arena-gold/20 text-arena-gold border border-arena-gold/40'
                      : isInProgress
                      ? 'bg-arena-green/20 text-arena-green border border-arena-green/40 animate-pulse'
                      : 'bg-arena-muted/20 text-arena-muted border border-arena-muted/40'
                  }`}
                >
                  {snapshot?.status ?? 'NOT STARTED'}
                </span>
              </div>
              <p className="text-arena-muted text-sm max-w-xl">
                The ultimate championship battleground. Formations, chemistry, and individual player
                ratings collide on the pitch to decide the champion.
              </p>
            </div>

            {/* Progress Counter */}
            {isInProgress && (
              <div className="flex items-center gap-4 bg-arena-surface/80 border border-arena-cardBorder rounded-xl p-4">
                <div className="text-center">
                  <span className="text-[10px] uppercase font-bold text-arena-muted block">
                    Current Round
                  </span>
                  <span className="text-xl font-black text-white font-display">
                    {snapshot.currentRound} / {snapshot.totalRounds}
                  </span>
                </div>
                <div className="h-8 w-px bg-arena-cardBorder" />
                <div className="text-center">
                  <span className="text-[10px] uppercase font-bold text-arena-muted block">
                    Matches Played
                  </span>
                  <span className="text-xl font-black text-arena-cyan font-display">
                    {snapshot.matches.filter((m) => m.status === 'SIMULATED').length} /{' '}
                    {snapshot.matches.length}
                  </span>
                </div>
              </div>
            )}
          </div>

        </div>

        {/* Error Alert */}
        {error && (
          <div className="p-4 rounded-xl bg-arena-red/10 border border-arena-red/30 text-arena-red text-sm flex items-center gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Tab Navigation */}
        <div className="flex items-center gap-2 border-b border-arena-cardBorder">
          <button
            onClick={() => setActiveTab('standings')}
            className={`px-5 py-3 rounded-t-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all ${
              activeTab === 'standings'
                ? 'bg-arena-card text-arena-gold border-t-2 border-arena-gold'
                : 'text-arena-muted hover:text-white'
            }`}
          >
            <BarChart2 className="w-4 h-4" />
            <span>Standings & Stats</span>
          </button>

          <button
            onClick={() => setActiveTab('fixtures')}
            className={`px-5 py-3 rounded-t-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all ${
              activeTab === 'fixtures'
                ? 'bg-arena-card text-arena-gold border-t-2 border-arena-gold'
                : 'text-arena-muted hover:text-white'
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>Fixtures & Results ({snapshot?.matches.length ?? 0})</span>
          </button>

          {(snapshot?.format === 'KNOCKOUT' || snapshot?.format === 'LEAGUE_PLAYOFF') && (
            <button
              onClick={() => setActiveTab('bracket')}
              className={`px-5 py-3 rounded-t-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all ${
                activeTab === 'bracket'
                  ? 'bg-arena-card text-arena-gold border-t-2 border-arena-gold'
                  : 'text-arena-muted hover:text-white'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>Knockout Bracket</span>
            </button>
          )}
        </div>

        {/* TAB 1: STANDINGS & LEADERBOARDS */}
        {activeTab === 'standings' && (
          <div className="space-y-6">
            {/* Standings Table */}
            <div className="bg-arena-card border border-arena-cardBorder rounded-2xl overflow-hidden shadow-lg">
              <div className="p-4 border-b border-arena-cardBorder/60 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-arena-gold" />
                  <h3 className="text-xs font-black uppercase tracking-wider text-white">
                    Official League Table
                  </h3>
                </div>
                <span className="text-[11px] text-arena-muted">3 Pts Win • 1 Pt Draw</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-arena-dark/60 text-arena-muted uppercase font-mono text-[10px]">
                    <tr>
                      <th className="py-3 px-4 text-center w-12">Pos</th>
                      <th className="py-3 px-4">Club</th>
                      <th className="py-3 px-3 text-center">P</th>
                      <th className="py-3 px-3 text-center">W</th>
                      <th className="py-3 px-3 text-center">D</th>
                      <th className="py-3 px-3 text-center">L</th>
                      <th className="py-3 px-3 text-center">GF</th>
                      <th className="py-3 px-3 text-center">GA</th>
                      <th className="py-3 px-3 text-center">GD</th>
                      <th className="py-3 px-4 text-center font-bold text-white">PTS</th>
                      <th className="py-3 px-4 text-center">Form</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-arena-cardBorder/40">
                    {snapshot?.standings && snapshot.standings.length > 0 ? (
                      snapshot.standings.map((team, idx) => (
                        <tr
                          key={team.teamId}
                          className={`hover:bg-arena-surface/40 transition-colors ${
                            idx === 0 ? 'bg-arena-gold/5' : ''
                          }`}
                        >
                          <td className="py-3 px-4 text-center font-mono font-bold">
                            <span
                              className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-[10px] ${
                                idx === 0
                                  ? 'bg-arena-gold text-arena-dark font-black'
                                  : idx < 4
                                  ? 'bg-arena-cyan/20 text-arena-cyan'
                                  : 'text-arena-muted'
                              }`}
                            >
                              {team.rank}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-bold text-white flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-lg bg-arena-surface border border-arena-cardBorder flex items-center justify-center text-[11px] font-black">
                              {team.badge ?? team.teamName.substring(0, 2).toUpperCase()}
                            </span>
                            <span>{team.teamName}</span>
                          </td>
                          <td className="py-3 px-3 text-center font-mono">{team.played}</td>
                          <td className="py-3 px-3 text-center font-mono text-arena-green">
                            {team.won}
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-arena-muted">
                            {team.drawn}
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-arena-red">
                            {team.lost}
                          </td>
                          <td className="py-3 px-3 text-center font-mono">{team.goalsFor}</td>
                          <td className="py-3 px-3 text-center font-mono">{team.goalsAgainst}</td>
                          <td
                            className={`py-3 px-3 text-center font-mono font-bold ${
                              team.goalDifference > 0
                                ? 'text-arena-green'
                                : team.goalDifference < 0
                                ? 'text-arena-red'
                                : 'text-arena-muted'
                            }`}
                          >
                            {team.goalDifference > 0 ? `+${team.goalDifference}` : team.goalDifference}
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-black text-sm text-arena-gold">
                            {team.points}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-1">
                              {team.form.length > 0 ? (
                                team.form.map((f, fIdx) => (
                                  <span
                                    key={fIdx}
                                    className={`w-5 h-5 rounded text-[10px] font-black flex items-center justify-center ${
                                      f === 'W'
                                        ? 'bg-arena-green text-arena-dark'
                                        : f === 'D'
                                        ? 'bg-arena-muted text-arena-dark'
                                        : 'bg-arena-red text-white'
                                    }`}
                                  >
                                    {f}
                                  </span>
                                ))
                              ) : (
                                <span className="text-[10px] text-arena-muted">-</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={11} className="py-8 text-center text-arena-muted">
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
                  <Award className="w-4 h-4 text-arena-gold" />
                  <h4 className="text-xs font-black uppercase tracking-wider text-white">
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
                          <span className="w-5 font-mono font-bold text-xs text-arena-muted text-center">
                            #{idx + 1}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-white block">
                              {s.playerName}
                            </span>
                            <span className="text-[10px] text-arena-muted">{s.teamName}</span>
                          </div>
                        </div>
                        <span className="text-sm font-black text-arena-gold font-mono">
                          {s.count} ⚽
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
                  <Activity className="w-4 h-4 text-arena-cyan" />
                  <h4 className="text-xs font-black uppercase tracking-wider text-white">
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
                          <span className="w-5 font-mono font-bold text-xs text-arena-muted text-center">
                            #{idx + 1}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-white block">
                              {a.playerName}
                            </span>
                            <span className="text-[10px] text-arena-muted">{a.teamName}</span>
                          </div>
                        </div>
                        <span className="text-sm font-black text-arena-cyan font-mono">
                          {a.count} 👟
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
                  <h4 className="text-xs font-black uppercase tracking-wider text-white">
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
                          <span className="w-5 font-mono font-bold text-xs text-arena-muted text-center">
                            #{idx + 1}
                          </span>
                          <div>
                            <span className="text-xs font-bold text-white block">
                              {m.playerName}
                            </span>
                            <span className="text-[10px] text-arena-muted">{m.teamName}</span>
                          </div>
                        </div>
                        <span className="text-sm font-black text-arena-gold font-mono">
                          {m.count} ⭐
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
              <div className="flex items-center gap-2 overflow-x-auto pb-2">
                <button
                  onClick={() => setSelectedRoundFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
                    selectedRoundFilter === 'all'
                      ? 'bg-arena-gold text-arena-dark'
                      : 'bg-arena-surface text-arena-muted hover:text-white'
                  }`}
                >
                  All Fixtures
                </button>
                {uniqueRounds.map((r) => (
                  <button
                    key={r}
                    onClick={() => setSelectedRoundFilter(r.toString())}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
                      selectedRoundFilter === r.toString()
                        ? 'bg-arena-gold text-arena-dark'
                        : 'bg-arena-surface text-arena-muted hover:text-white'
                    }`}
                  >
                    Round {r}
                  </button>
                ))}
              </div>
            )}

            {/* Matches List */}
            {filteredMatches.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredMatches.map((m) => {
                  const isSimulated = m.status === 'SIMULATED';
                  return (
                    <div
                      key={m.id}
                      className={`bg-arena-card border rounded-2xl p-4 transition-all space-y-3 ${
                        m.id === latestMatchId
                          ? 'border-arena-gold shadow-gold-glow'
                          : 'border-arena-cardBorder hover:border-arena-cardBorder/80'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-arena-muted border-b border-arena-cardBorder/40 pb-2">
                        <span className="font-mono uppercase font-bold text-arena-gold">
                          {m.stage.replace('_', ' ')} • Match #{m.matchOrder}
                        </span>
                        <span
                          className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                            isSimulated
                              ? 'bg-arena-green/20 text-arena-green'
                              : 'bg-arena-surface text-arena-muted'
                          }`}
                        >
                          {m.id === latestMatchId ? 'JUST PLAYED' : isSimulated ? 'FT' : 'SCHEDULED'}
                        </span>
                      </div>

                      {/* Teams and Score */}
                      <div className="grid grid-cols-5 items-center gap-2">
                        {/* Home Team */}
                        <div className="col-span-2 text-right">
                          <span
                            className={`text-sm font-bold block truncate ${
                              isSimulated && m.homeScore > m.awayScore ? 'text-arena-gold' : 'text-white'
                            }`}
                          >
                            {m.homeTeamName}
                          </span>
                        </div>

                        {/* Score Box */}
                        <div className="col-span-1 text-center">
                          {isSimulated ? (
                            <div className="px-2.5 py-1 rounded-lg bg-arena-dark border border-arena-cardBorder/60 inline-block">
                              <span className="text-base font-black font-mono text-white">
                                {m.homeScore} - {m.awayScore}
                              </span>
                              {m.homePenaltyScore !== null && m.awayPenaltyScore !== null && (
                                <span className="block text-[9px] text-arena-muted font-mono">
                                  ({m.homePenaltyScore}-{m.awayPenaltyScore} pen)
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs font-mono text-arena-muted font-bold">vs</span>
                          )}
                        </div>

                        {/* Away Team */}
                        <div className="col-span-2 text-left">
                          <span
                            className={`text-sm font-bold block truncate ${
                              isSimulated && m.awayScore > m.homeScore ? 'text-arena-gold' : 'text-white'
                            }`}
                          >
                            {m.awayTeamName}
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
                              className="px-3 py-1 rounded bg-arena-surface hover:bg-arena-cardBorder text-[10px] font-bold text-white uppercase tracking-wider transition-all"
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
                      <h4 className="text-xs font-black uppercase tracking-wider text-arena-gold">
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
                              m.homeTeam.isWinner ? 'font-bold text-arena-gold' : 'text-white'
                            }`}
                          >
                            <span className="truncate">{m.homeTeam.name}</span>
                            <span className="font-mono font-bold">
                              {m.status === 'SIMULATED' ? m.homeTeam.score : '-'}
                            </span>
                          </div>

                          <div className="h-px bg-arena-cardBorder/40 my-1" />

                          {/* Away */}
                          <div
                            className={`flex items-center justify-between text-xs py-1 ${
                              m.awayTeam.isWinner ? 'font-bold text-arena-gold' : 'text-white'
                            }`}
                          >
                            <span className="truncate">{m.awayTeam.name}</span>
                            <span className="font-mono font-bold">
                              {m.status === 'SIMULATED' ? m.awayTeam.score : '-'}
                            </span>
                          </div>

                          {m.status === 'SIMULATED' && m.homeTeam.penaltyScore !== null && (
                            <span className="text-[9px] text-arena-muted block text-center font-mono mt-1">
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
          <div className="mt-6 p-4 rounded-xl bg-gradient-to-r from-arena-gold/20 via-arena-gold/10 to-transparent border border-arena-gold/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-arena-gold/20 border border-arena-gold flex items-center justify-center text-arena-gold shadow-gold-glow">
                <Trophy className="w-6 h-6 animate-bounce" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-extrabold tracking-widest text-arena-gold block">
                  Official Champion Crowned
                </span>
                <h3 className="text-lg font-black text-white font-display">
                  {snapshot.championTeamName}
                </h3>
              </div>
            </div>
            <button
              onClick={() => setShowTrophyModal(true)}
              className="px-4 py-2.5 rounded-xl bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-gold-glow flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-4 h-4" />
              <span>Celebration Ceremony</span>
            </button>
          </div>
        )}
      </div>

      {/* MATCH CENTER MODAL */}
      {selectedMatch && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-6 relative shadow-2xl">
            <button
              onClick={() => setSelectedMatch(null)}
              className="absolute top-4 right-4 p-2 rounded-lg bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Scoreboard Header */}
            <div className="text-center space-y-3 pt-2">
              <span className="text-[10px] uppercase font-bold text-arena-gold font-mono tracking-widest">
                {selectedMatch.stage.replace('_', ' ')} • FULL TIME
              </span>
              <div className="flex items-center justify-center gap-6">
                <div className="flex-1 text-right">
                  <h3 className="text-lg font-black text-white">{selectedMatch.homeTeamName}</h3>
                </div>
                <div className="px-5 py-2 rounded-xl bg-arena-dark border border-arena-cardBorder">
                  <span className="text-3xl font-black font-mono text-white">
                    {selectedMatch.homeScore} - {selectedMatch.awayScore}
                  </span>
                  {selectedMatch.homePenaltyScore !== null && (
                    <span className="block text-[10px] text-arena-muted font-mono">
                      ({selectedMatch.homePenaltyScore}-{selectedMatch.awayPenaltyScore} pens)
                    </span>
                  )}
                </div>
                <div className="flex-1 text-left">
                  <h3 className="text-lg font-black text-white">{selectedMatch.awayTeamName}</h3>
                </div>
              </div>
            </div>

            {/* Match Statistics Bars */}
            {selectedMatch.statistics && (
              <div className="bg-arena-dark/60 rounded-xl p-4 border border-arena-cardBorder/60 space-y-3">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-arena-muted text-center">
                  Match Statistics
                </h4>

                {/* Possession Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-mono font-bold">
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
                <div className="grid grid-cols-3 text-xs font-mono text-center pt-2 divide-x divide-arena-cardBorder/40">
                  <div>
                    <span className="text-white font-bold">{selectedMatch.statistics.homeShots}</span>
                    <span className="block text-[10px] text-arena-muted font-sans uppercase">Shots</span>
                    <span className="text-white font-bold">{selectedMatch.statistics.awayShots}</span>
                  </div>
                  <div>
                    <span className="text-white font-bold">
                      {selectedMatch.statistics.homeShotsOnTarget}
                    </span>
                    <span className="block text-[10px] text-arena-muted font-sans uppercase">
                      On Target
                    </span>
                    <span className="text-white font-bold">
                      {selectedMatch.statistics.awayShotsOnTarget}
                    </span>
                  </div>
                  <div>
                    <span className="text-white font-bold">{selectedMatch.statistics.homeSaves}</span>
                    <span className="block text-[10px] text-arena-muted font-sans uppercase">Saves</span>
                    <span className="text-white font-bold">{selectedMatch.statistics.awaySaves}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Match Events Timeline */}
            <div className="space-y-3">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-arena-muted">
                Match Timeline & Events
              </h4>
              <div className="space-y-2 max-h-60 overflow-y-auto pr-2">
                {selectedMatch.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start gap-2.5 p-2 rounded-lg bg-arena-surface/40 border border-arena-cardBorder/40 text-xs"
                  >
                    <span className="font-mono font-bold text-arena-gold w-8 flex-shrink-0">
                      {ev.minute}&apos;
                    </span>
                    <span className="flex-shrink-0">
                      {ev.eventType === 'GOAL' || ev.eventType === 'PENALTY_GOAL'
                        ? '⚽'
                        : ev.eventType === 'SAVE'
                        ? '🧤'
                        : ev.eventType === 'YELLOW_CARD'
                        ? '🟨'
                        : ev.eventType === 'RED_CARD'
                        ? '🟥'
                        : '⏱️'}
                    </span>
                    <div className="flex-1">
                      <span className="text-white">{ev.description}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Match Narrative Report */}
            {selectedMatch.reportText && (
              <div className="p-4 rounded-xl bg-arena-surface/40 border border-arena-cardBorder/60 space-y-2">
                <div className="flex items-center gap-1.5 text-arena-gold text-xs font-bold uppercase tracking-wider">
                  <FileText className="w-3.5 h-3.5" />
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
              className="absolute top-4 right-4 p-2 rounded-lg bg-arena-surface text-arena-muted hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-24 h-24 rounded-full bg-arena-gold/20 border-2 border-arena-gold mx-auto flex items-center justify-center text-arena-gold shadow-gold-glow animate-bounce">
              <Trophy className="w-12 h-12" />
            </div>

            <div className="space-y-1">
              <span className="text-xs font-extrabold uppercase tracking-widest text-arena-gold block">
                Tournament Champions
              </span>
              <h2 className="text-3xl font-black text-white font-display">
                {snapshot.championTeamName}
              </h2>
            </div>

            <p className="text-xs text-arena-muted max-w-sm mx-auto">
              After an exhilarating campaign of tactical battles and auction masterclasses,{' '}
              <strong className="text-white">{snapshot.championTeamName}</strong> lifts the coveted
              Fantasy Football Auction Arena Trophy!
            </p>

            <div className="pt-2">
              <button
                onClick={() => setShowTrophyModal(false)}
                className="w-full py-3 rounded-xl bg-arena-gold text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-gold-glow"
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
