'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Shield,
  Users,
  ArrowLeft,
  Sparkles,
  Save,
  Send,
  Lock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Search,
  Filter,
  Layers,
  ChevronRight,
  GripVertical,
  Plus,
  X,
} from 'lucide-react';
import { Formation, FinalLineupDetails, PitchSlot, LineupSlotAssignment } from '@/modules/lineup/types';
import { SquadPlayerItem } from '@/modules/squad/types';
import { FootballPitch } from '@/components/pitch/FootballPitch';
import { FormationSelector } from '@/components/pitch/FormationSelector';
import { LineupValidationPanel } from '@/components/pitch/LineupValidationPanel';
import { getFormationConfig, isSlotCompatible } from '@/modules/lineup/formation.service';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import { PhaseBannerView, useRoomPhase } from '@/components/common/PhaseBanner';

export default function LineupPitchBuilderPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params.code as string)?.toUpperCase();

  const [lineupData, setLineupData] = useState<FinalLineupDetails | null>(null);
  // Elevens are locked during squad submission (after trading, before the tournament).
  const { phase, remainingSeconds } = useRoomPhase(code, lineupData?.roomId);
  const lockOpen = phase?.phase === 'SQUAD_SUBMISSION';
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const notify = useNotification();
  const confirm = useConfirm();

  // Active Formation & Local Draft Assignments
  const [currentFormation, setCurrentFormation] = useState<Formation>(Formation.F_433);
  const [assignments, setAssignments] = useState<LineupSlotAssignment[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<PitchSlot | null>(null);
  const [benchSearchTerm, setBenchSearchTerm] = useState<string>('');
  const [benchFilterGroup, setBenchFilterGroup] = useState<string>('ALL');

  useEffect(() => {
    let isMounted = true;

    async function loadLineup() {
      try {
        // 1. Get room details for team ID
        const roomRes = await fetch(`/api/rooms/${code}`);
        const roomData = await roomRes.json();
        if (!roomRes.ok || !roomData.success) {
          throw new Error(roomData.error || 'Failed to load room details');
        }

        const teamId = roomData.room.currentUserMembership?.teamId || roomData.room.teams[0]?.id;
        if (!teamId) {
          throw new Error('No team found in this room. Please create or join a team first.');
        }

        // 2. Fetch Lineup
        const lineupRes = await fetch(`/api/rooms/${code}/teams/${teamId}/lineup`);
        const lineupJson = await lineupRes.json();
        if (!lineupRes.ok || !lineupJson.success) {
          throw new Error(lineupJson.error || 'Failed to load lineup');
        }

        if (isMounted) {
          const l: FinalLineupDetails = lineupJson.lineup;
          setLineupData(l);
          setCurrentFormation(l.formation);

          // Populate local assignments from startingXI
          const initialAssignments: LineupSlotAssignment[] = l.startingXI
            .filter((item) => item.player !== null)
            .map((item) => ({
              slotId: item.slot.slotId,
              playerId: item.player!.playerId,
            }));
          setAssignments(initialAssignments);
          setLoading(false);
        }
      } catch (err: any) {
        if (isMounted) {
          setError(err.message);
          setLoading(false);
        }
      }
    }

    loadLineup();

    return () => {
      isMounted = false;
    };
  }, [code]);

  // Handle changing formation
  const handleSelectFormation = (newFormation: Formation) => {
    setCurrentFormation(newFormation);
    const newConfig = getFormationConfig(newFormation);
    const newSlotIds = new Set(newConfig.slots.map((s) => s.slotId));

    // Keep valid slot assignments, discard non-existing slots
    const preserved = assignments.filter((a) => newSlotIds.has(a.slotId));
    setAssignments(preserved);
    setSelectedSlot(null);
  };

  // Assign player to slot
  const handleAssignPlayerToSlot = (playerId: string, slotId: string) => {
    setAssignments((prev) => {
      // Remove player from any slot they currently occupy
      const filtered = prev.filter((a) => a.playerId !== playerId && a.slotId !== slotId);
      return [...filtered, { slotId, playerId }];
    });
    setSelectedSlot(null);
  };

  // Remove player from slot
  const handleRemovePlayerFromSlot = (slotId: string) => {
    setAssignments((prev) => prev.filter((a) => a.slotId !== slotId));
    if (selectedSlot?.slotId === slotId) {
      setSelectedSlot(null);
    }
  };

  // Auto-Suggest Best Starting XI (exact search on the server)
  const handleAutoSuggest = async () => {
    if (!lineupData) return;
    setIsSaving(true);
    try {
      const fetchSuggestion = async (formation: Formation) => {
        const res = await fetch(`/api/rooms/${code}/teams/${lineupData.teamId}/lineup/suggest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ formation }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to auto-suggest');
        return data.suggestion as {
          assignments: { slotId: string; playerId: string }[];
          unfilledSlots: string[];
          isComplete: boolean;
          playableFormations: Formation[];
        };
      };
      const label = (f: Formation) => getFormationConfig(f).code;

      const suggestion = await fetchSuggestion(currentFormation);
      if (suggestion.isComplete) {
        setAssignments(suggestion.assignments);
        setToastMessage({ type: 'success', text: `Strongest starting eleven selected for ${label(currentFormation)}.` });
        setTimeout(() => setToastMessage(null), 4000);
      } else if (suggestion.playableFormations.length > 0) {
        // The chosen formation cannot be filled: switch to the strongest one that can.
        const best = suggestion.playableFormations[0];
        const switched = await fetchSuggestion(best);
        setCurrentFormation(best);
        setAssignments(switched.assignments);
        setSelectedSlot(null);
        setToastMessage({
          type: 'success',
          text: `Your squad cannot fill a ${label(currentFormation)}, so ${label(best)} was selected: the strongest formation it can field.`,
        });
        setTimeout(() => setToastMessage(null), 7000);
      } else {
        // No formation can be filled: place everyone who fits and say what is missing.
        setAssignments(suggestion.assignments);
        const slots = getFormationConfig(currentFormation).slots;
        const missing = suggestion.unfilledSlots.map((id) => slots.find((s) => s.slotId === id)?.assignedPosition ?? id);
        setToastMessage({
          type: 'error',
          text: `Your squad cannot field a legal eleven in any formation. ${label(currentFormation)} is still missing: ${missing.join(', ')}.`,
        });
        setTimeout(() => setToastMessage(null), 8000);
      }
    } catch (err: any) {
      setToastMessage({ type: 'error', text: err.message });
      setTimeout(() => setToastMessage(null), 5000);
    } finally {
      setIsSaving(false);
    }
  };

  // Save Draft
  const handleSaveDraft = async () => {
    if (!lineupData) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/rooms/${code}/teams/${lineupData.teamId}/lineup`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formation: currentFormation,
          assignments,
          expectedVersion: lineupData.version,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save draft');

      setLineupData(data.lineup);
      notify.success('Tactical Draft Saved', 'Tactical lineup draft saved successfully!');
      setToastMessage({ type: 'success', text: 'Tactical lineup draft saved successfully!' });
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err: any) {
      notify.error('Save Failed', err.message);
      setToastMessage({ type: 'error', text: err.message });
      setTimeout(() => setToastMessage(null), 5000);
    } finally {
      setIsSaving(false);
    }
  };

  // Lock Eleven: the team's final starting eleven for the tournament
  const handleSubmitFinal = async () => {
    const ok = await confirm({
      title: 'Lock Your Eleven?',
      description:
        'Your starting eleven and formation become final for the tournament. Once locked, they cannot be changed.',
      confirmText: 'Lock Eleven',
      variant: 'warning',
    });
    if (!ok) return;
    if (!lineupData) return;

    setIsSaving(true);
    try {
      const res = await fetch(`/api/rooms/${code}/teams/${lineupData.teamId}/lineup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formation: currentFormation,
          assignments,
          expectedVersion: lineupData.version,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Locking the eleven failed');

      setLineupData(data.lineup);
      notify.success('Eleven Locked', 'Your starting eleven is locked for the tournament.');
      setToastMessage({
        type: 'success',
        text: 'Your starting eleven is locked for the tournament.',
      });
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err: any) {
      notify.error('Lock Failed', err.message);
      setToastMessage({ type: 'error', text: err.message });
      setTimeout(() => setToastMessage(null), 5000);
    } finally {
      setIsSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-arena-dark flex flex-col items-center justify-center p-4">
        <div className="w-16 h-16 border-4 border-arena-cyan/30 border-t-arena-cyan rounded-full animate-spin mb-4" />
        <h2 className="text-xl font-bold font-display uppercase tracking-widest text-white">
          Initializing Pitch Builder
        </h2>
        <p className="text-xs text-arena-muted mt-2">Loading tactical coordinates and team roster...</p>
      </div>
    );
  }

  if (error || !lineupData) {
    return (
      <div className="min-h-screen bg-arena-dark flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-arena-card border border-arena-cardBorder rounded-2xl p-8 text-center shadow-card-depth">
          <AlertTriangle className="w-12 h-12 text-arena-rose mx-auto mb-4" />
          <h2 className="text-xl font-bold text-white uppercase font-display">Lineup Builder Unavailable</h2>
          <p className="text-xs text-arena-muted my-4">{error || 'Could not locate team lineup.'}</p>
          <Link
            href={`/rooms/${code}`}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-arena-cyan text-arena-dark font-bold text-xs uppercase"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Room Lobby
          </Link>
        </div>
      </div>
    );
  }

  // Combine all squad players from startingXI + bench
  const allSquadPlayers: SquadPlayerItem[] = [
    ...lineupData.startingXI.filter((s) => s.player !== null).map((s) => s.player!),
    ...lineupData.bench,
  ];

  // Map of playerId -> player
  const playerMap = new Map<string, SquadPlayerItem>();
  for (const p of allSquadPlayers) {
    playerMap.set(p.playerId, p);
  }

  // Active Formation Config & Slots
  const currentConfig = getFormationConfig(currentFormation);
  const assignedPlayerIds = new Set(assignments.map((a) => a.playerId));

  // Synthesize current pitch slots
  const pitchSlots = currentConfig.slots.map((slot) => {
    const assignment = assignments.find((a) => a.slotId === slot.slotId);
    const player = assignment ? playerMap.get(assignment.playerId) || null : null;
    let isEligible = true;
    let eligibilityReason: string | undefined = undefined;

    if (player) {
      isEligible = isSlotCompatible(slot, player);
      if (!isEligible) {
        eligibilityReason = `Out of position: Requires ${slot.assignedPosition}, player is ${player.primaryPosition}`;
      }
    }

    return {
      slot,
      player,
      isEligible,
      eligibilityReason,
    };
  });

  // Calculate live tactical formation stats
  const activePlayers = pitchSlots.filter((ps) => ps.player !== null).map((ps) => ps.player!);
  const gkPlayer = pitchSlots.find((ps) => ps.slot.isGoalkeeper)?.player;
  const defPlayers = pitchSlots.filter((ps) => ps.slot.positionGroup === 'DEFENDER' && ps.player).map((ps) => ps.player!);
  const midPlayers = pitchSlots.filter((ps) => ps.slot.positionGroup === 'MIDFIELDER' && ps.player).map((ps) => ps.player!);
  const attPlayers = pitchSlots.filter((ps) => ps.slot.positionGroup === 'ATTACKER' && ps.player).map((ps) => ps.player!);

  const currentStats = {
    averageRating: activePlayers.length,
    goalkeeperRating: gkPlayer ? 1 : 0,
    defensiveRating: defPlayers.length,
    midfieldRating: midPlayers.length,
    attackingRating: attPlayers.length,
  };

  // Validation errors check
  const validationErrors: string[] = [];
  if (assignments.length !== 11) {
    validationErrors.push(`11 players required (currently ${assignments.length} selected).`);
  }
  if (!gkPlayer) {
    validationErrors.push('A goalkeeper is required.');
  }
  const ineligible = pitchSlots.filter((ps) => ps.player && !ps.isEligible);
  if (ineligible.length > 0) {
    validationErrors.push(`${ineligible.length} player(s) placed in incompatible positions.`);
  }

  const isCurrentLineupValid = validationErrors.length === 0;

  // Filtered bench list
  const benchPlayers = allSquadPlayers
    .filter((p) => {
      const isAssigned = assignedPlayerIds.has(p.playerId);
      const matchesSearch =
        p.name.toLowerCase().includes(benchSearchTerm.toLowerCase()) ||
        p.primaryPosition.toLowerCase().includes(benchSearchTerm.toLowerCase());
      const matchesGroup =
        benchFilterGroup === 'ALL' ||
        p.positionGroup === benchFilterGroup ||
        (benchFilterGroup === 'BENCH_ONLY' && !isAssigned);

      return matchesSearch && matchesGroup;
    })
    .sort((a, b) => a.primaryPosition.localeCompare(b.primaryPosition) || a.name.localeCompare(b.name));

  return (
    <div className="min-h-screen bg-[#060a12] text-white">
      {/* Top Header */}
      <header className="border-b border-arena-cardBorder/60 bg-arena-card/80 backdrop-blur-md sticky top-0 z-40 px-4 sm:px-8 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href={`/rooms/${code}/squad`}
              className="p-2 rounded-lg bg-arena-surface hover:bg-arena-cardBorder text-arena-muted hover:text-white transition-all"
              title="Return to Squad Headquarters"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-arena-cyan bg-arena-dark px-2 py-0.5 rounded border border-arena-cyan/30">
                  #{code}
                </span>
                <h1 className="text-lg font-black font-display uppercase tracking-wider text-white">
                  {lineupData.teamName} • Tactical Pitch Builder
                </h1>
              </div>
              <span className="text-[11px] text-arena-muted mt-0.5 block">
                Visual Starting XI Formation, Drag & Drop Pitch, and Tactical Synergy
              </span>
            </div>
          </div>

          {/* Quick status pill & toast */}
          <div className="flex items-center gap-3">
            {toastMessage && (
              <div
                className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 shadow-md animate-fade-in ${
                  toastMessage.type === 'success'
                    ? 'bg-arena-green/20 border border-arena-green text-arena-green'
                    : 'bg-arena-rose/20 border border-arena-rose text-arena-rose'
                }`}
              >
                {toastMessage.type === 'success' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                <span>{toastMessage.text}</span>
              </div>
            )}

            <div className="bg-arena-dark/90 px-3 py-1 rounded-full border border-arena-cardBorder text-xs flex items-center gap-2">
              <span className="text-arena-muted uppercase font-semibold text-[10px]">Formation:</span>
              <span className="font-mono font-black text-arena-cyan">{currentConfig.code}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        <PhaseBannerView
          code={code}
          phase={phase}
          remainingSeconds={remainingSeconds}
          pagePhases={['SQUAD_SUBMISSION']}
        />
      </div>

      {/* Main 3-Column Layout */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT COLUMN: Squad & Bench Roster (3 Columns) */}
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 shadow-card-depth space-y-3">
            <div className="flex items-center justify-between border-b border-arena-cardBorder pb-2">
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-arena-cyan" />
                <h2 className="text-xs font-bold font-display uppercase tracking-wider text-white">
                  Squad Roster ({allSquadPlayers.length})
                </h2>
              </div>
              <span className="text-[10px] text-arena-muted font-mono font-bold">
                {allSquadPlayers.length - assignments.length} on bench
              </span>
            </div>

            {/* Selected slot indicator */}
            {selectedSlot ? (
              <div className="p-2.5 bg-arena-cyan/10 border border-arena-cyan/40 rounded-xl text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-arena-cyan font-bold uppercase text-[10px]">
                    Selecting for: {selectedSlot.roleName} ({selectedSlot.assignedPosition})
                  </span>
                  <button
                    onClick={() => setSelectedSlot(null)}
                    className="text-arena-muted hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-[10px] text-arena-muted">
                  Click a player below to assign them to this pitch position.
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-arena-muted">
                Drag a player onto the pitch, or click any slot to select.
              </p>
            )}

            {/* Bench Search & Group Filter */}
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-arena-muted absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Filter players..."
                  value={benchSearchTerm}
                  onChange={(e) => setBenchSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-arena-dark border border-arena-cardBorder rounded-xl text-white text-xs focus:outline-none focus:border-arena-cyan"
                />
              </div>

              <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[10px]">
                {['ALL', 'GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'ATTACKER'].map((grp) => (
                  <button
                    key={grp}
                    onClick={() => setBenchFilterGroup(grp)}
                    className={`py-1 px-2 rounded-lg font-bold uppercase whitespace-nowrap transition-all ${
                      benchFilterGroup === grp
                        ? 'bg-arena-cyan text-arena-dark font-black'
                        : 'bg-arena-surface text-arena-muted hover:text-white'
                    }`}
                  >
                    {grp === 'ALL' ? 'All' : grp.slice(0, 3)}
                  </button>
                ))}
              </div>
            </div>

            {/* Draggable / Clickable Bench Roster */}
            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {benchPlayers.map((player) => {
                const isAssigned = assignedPlayerIds.has(player.playerId);
                const isCompatibleWithSelectedSlot =
                  selectedSlot ? isSlotCompatible(selectedSlot, player) : true;

                return (
                  <div
                    key={player.playerId}
                    draggable={!isAssigned && lineupData.canEdit}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', player.playerId);
                    }}
                    onClick={() => {
                      if (selectedSlot && lineupData.canEdit) {
                        handleAssignPlayerToSlot(player.playerId, selectedSlot.slotId);
                      }
                    }}
                    className={`p-2.5 rounded-xl border flex items-center justify-between transition-all group ${
                      isAssigned
                        ? 'bg-arena-dark/40 border-arena-cardBorder/40 opacity-60'
                        : selectedSlot
                        ? isCompatibleWithSelectedSlot
                          ? 'bg-arena-cyan/10 border-arena-cyan/40 hover:bg-arena-cyan/20 cursor-pointer shadow-sm'
                          : 'bg-arena-surface/60 border-arena-cardBorder/50 opacity-40 cursor-not-allowed'
                        : 'bg-arena-surface/80 border-arena-cardBorder hover:border-arena-cyan cursor-grab active:cursor-grabbing'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <GripVertical className="w-3.5 h-3.5 text-arena-muted opacity-40 group-hover:opacity-100 flex-shrink-0" />
                      <div className="w-8 h-7 rounded-lg bg-arena-dark flex items-center justify-center font-display font-black text-xs text-arena-cyan border border-arena-cardBorder">
                        {player.primaryPosition}
                      </div>
                      <div>
                        <span className="text-xs font-bold text-white block leading-tight">
                          {player.name}
                        </span>
                        <span className="text-[10px] text-arena-muted">
                          {player.primaryPosition}
                          {player.secondaryPosition ? ` • ${player.secondaryPosition}` : ''}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isAssigned ? (
                        <span className="text-[9px] font-bold text-arena-green uppercase bg-arena-green/10 px-1.5 py-0.5 rounded border border-arena-green/30">
                          Fielded
                        </span>
                      ) : selectedSlot ? (
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded bg-arena-cyan text-arena-dark font-black text-[10px] uppercase shadow-cyan-glow"
                        >
                          Select
                        </button>
                      ) : (
                        <span className="text-[10px] font-mono font-bold text-arena-muted">
                          ${player.purchasePrice.toFixed(1)}M
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        {/* CENTER COLUMN: Pitch & Formation (6 Columns) */}
        <section className="lg:col-span-6 space-y-4">
          {/* Formation Picker Dropdown */}
          <FormationSelector
            currentFormation={currentFormation}
            onSelectFormation={handleSelectFormation}
            disabled={!lineupData.canEdit}
          />

          {/* Interactive Football Pitch */}
          <FootballPitch
            slots={pitchSlots}
            selectedSlotId={selectedSlot?.slotId}
            onSlotClick={(slot) => {
              if (lineupData.canEdit) setSelectedSlot(slot);
            }}
            onRemovePlayer={(slotId) => {
              if (lineupData.canEdit) handleRemovePlayerFromSlot(slotId);
            }}
            onDropPlayerOnSlot={(playerId, slotId) => {
              if (lineupData.canEdit) handleAssignPlayerToSlot(playerId, slotId);
            }}
          />
        </section>

        {/* RIGHT COLUMN: Tactical Analytics & Submission (3 Columns) */}
        <aside className="lg:col-span-3 space-y-4">
          <LineupValidationPanel
            stats={currentStats}
            assignedCount={assignments.length}
            status={lineupData.status}
            isValid={isCurrentLineupValid}
            errors={validationErrors}
            warnings={[]}
            isCaptain={lineupData.isCaptain}
            canEdit={lineupData.canEdit}
            onAutoSuggest={handleAutoSuggest}
            onSaveDraft={handleSaveDraft}
            onSubmitFinal={handleSubmitFinal}
            lockOpen={lockOpen}
            isSaving={isSaving}
          />
        </aside>
      </main>
    </div>
  );
}
