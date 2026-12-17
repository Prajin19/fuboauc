'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Close, Alert, Search, Lock } from '@/components/icons';
import { Formation, FinalLineupDetails, LineupSlotAssignment, PitchSlot } from '@/modules/lineup/types';
import { SquadPlayerItem } from '@/modules/squad/types';
import { FootballPitch } from '@/components/pitch/FootballPitch';
import { FormationSelector } from '@/components/pitch/FormationSelector';
import { LineupValidationPanel } from '@/components/pitch/LineupValidationPanel';
import { PitchPlayerMarker, SlotHighlight } from '@/components/pitch/PitchPlayerMarker';
import { BenchPlayerCard } from '@/components/pitch/BenchPlayerCard';
import { usePointerDrag } from '@/components/pitch/usePointerDrag';
import { initialsOf, shortNameOf } from '@/components/pitch/position-style';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import { ScrollStrip } from '@/components/common/ScrollStrip';
import { getFormationConfig, isNaturalFit, isSlotCompatible, slotLabel } from '@/modules/lineup/formation.service';
import { useNotification, useConfirm } from '@/components/common/NotificationContext';
import { PhaseBannerView, useRoomPhase } from '@/components/common/PhaseBanner';
import { TeamCrest } from '@/components/ui/TeamCrest';

/** What is picked (tapped) or dragged: a bench player, or a place on the pitch. */
type Pick = { from: 'bench'; playerId: string } | { from: 'slot'; slotId: string };

const POSITION_ORDER = ['GK', 'CB', 'LB', 'RB', 'DMF', 'CMF', 'AMF', 'LMF', 'RMF', 'LWF', 'RWF', 'SS', 'CF'];
const BENCH_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'GOALKEEPER', label: 'GK' },
  { id: 'DEFENDER', label: 'DEF' },
  { id: 'MIDFIELDER', label: 'MID' },
  { id: 'ATTACKER', label: 'ATT' },
];

export default function LineupPitchBuilderPage() {
  const params = useParams();
  const code = (params.code as string)?.toUpperCase();

  const [lineupData, setLineupData] = useState<FinalLineupDetails | null>(null);
  // Elevens are locked during squad submission (after trading, before the tournament).
  // The screen of squad submission; during trading it may stay open (to draft an eleven).
  const { phase, remainingSeconds } = useRoomPhase(code, lineupData?.roomId, { pagePhases: ['SQUAD_SUBMISSION'], stayIn: ['TRADING'] });
  const lockOpen = phase?.phase === 'SQUAD_SUBMISSION';
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const notify = useNotification();
  const confirm = useConfirm();

  // Active formation and the local draft
  const [currentFormation, setCurrentFormation] = useState<Formation>(Formation.F_433);
  const [assignments, setAssignments] = useState<LineupSlotAssignment[]>([]);
  const [picked, setPicked] = useState<Pick | null>(null);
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

  // Every squad player (starting eleven + bench), by id
  const playerMap = useMemo(() => {
    const map = new Map<string, SquadPlayerItem>();
    if (!lineupData) return map;
    for (const item of lineupData.startingXI) if (item.player) map.set(item.player.playerId, item.player);
    for (const p of lineupData.bench) map.set(p.playerId, p);
    return map;
  }, [lineupData]);

  const canEdit = Boolean(lineupData?.canEdit);

  // Put a bench player on a place; whoever stood there goes to the bench.
  const placeOnSlot = (playerId: string, slotId: string) => {
    setAssignments((prev) => [...prev.filter((a) => a.playerId !== playerId && a.slotId !== slotId), { slotId, playerId }]);
  };

  // Move a pitch player to another place, swapping with whoever stands there.
  const moveBetweenSlots = (fromSlotId: string, toSlotId: string) => {
    if (fromSlotId === toSlotId) return;
    setAssignments((prev) => {
      const moving = prev.find((a) => a.slotId === fromSlotId);
      if (!moving) return prev;
      const other = prev.find((a) => a.slotId === toSlotId);
      const rest = prev.filter((a) => a.slotId !== fromSlotId && a.slotId !== toSlotId);
      return [
        ...rest,
        { slotId: toSlotId, playerId: moving.playerId },
        ...(other ? [{ slotId: fromSlotId, playerId: other.playerId }] : []),
      ];
    });
  };

  const sendToBench = (slotId: string) => {
    setAssignments((prev) => prev.filter((a) => a.slotId !== slotId));
    setPicked(null);
  };

  // A drop from a drag: onto a place, or back onto the bench.
  const { drag, dragProps, wasDrag } = usePointerDrag<Pick>((source, target) => {
    if (!canEdit) return;
    if (target === 'bench') {
      if (source.from === 'slot') sendToBench(source.slotId);
    } else if (target.startsWith('slot:')) {
      const slotId = target.slice('slot:'.length);
      if (source.from === 'bench') placeOnSlot(source.playerId, slotId);
      else moveBetweenSlots(source.slotId, slotId);
    }
    setPicked(null);
  });

  // Escape drops whatever is picked.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicked(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Changing formation keeps players whose place exists in the new one, and moves the others
  // to a free place they can play in the new shape when there is one (else to the bench).
  // A new formation keeps everyone on the pitch: a player keeps a place with the same id, else takes
  // the nearest free place they can play, else the nearest free outfield place (shown out of position).
  const handleSelectFormation = (newFormation: Formation) => {
    if (newFormation === currentFormation) return;
    const oldSlots = new Map(getFormationConfig(currentFormation).slots.map((s) => [s.slotId, s]));
    const newSlots = getFormationConfig(newFormation).slots;
    const newSlotIds = new Set(newSlots.map((s) => s.slotId));
    const next = assignments.filter((a) => newSlotIds.has(a.slotId));
    const taken = new Set(next.map((a) => a.slotId));
    const nearestFree = (from: PitchSlot | undefined, fits: (s: PitchSlot) => boolean) => {
      let best: PitchSlot | undefined;
      let bestDistance = Infinity;
      for (const s of newSlots) {
        if (taken.has(s.slotId) || !fits(s)) continue;
        const d = from ? Math.hypot(s.pitchCoordinateX - from.pitchCoordinateX, s.pitchCoordinateY - from.pitchCoordinateY) : 0;
        if (d < bestDistance) {
          best = s;
          bestDistance = d;
        }
      }
      return best;
    };
    const seat = (a: LineupSlotAssignment, fits: (s: PitchSlot, player: SquadPlayerItem) => boolean) => {
      const player = playerMap.get(a.playerId);
      const free = player && nearestFree(oldSlots.get(a.slotId), (s) => fits(s, player));
      if (!free) return false;
      next.push({ slotId: free.slotId, playerId: a.playerId });
      taken.add(free.slotId);
      return true;
    };
    const moving = assignments.filter((a) => !newSlotIds.has(a.slotId));
    const unseated = moving.filter((a) => !seat(a, (s, player) => isSlotCompatible(s, player)));
    for (const a of unseated) seat(a, (s, player) => !s.isGoalkeeper && player.primaryPosition !== 'GK');
    setCurrentFormation(newFormation);
    setAssignments(next);
    setPicked(null);
  };

  // Tap a bench player: place them on the picked place, or pick them.
  const handleBenchTap = (playerId: string) => {
    if (!canEdit || wasDrag()) return;
    if (picked?.from === 'slot') {
      placeOnSlot(playerId, picked.slotId);
      setPicked(null);
    } else if (picked?.from === 'bench' && picked.playerId === playerId) {
      setPicked(null);
    } else {
      setPicked({ from: 'bench', playerId });
    }
  };

  // Tap a place: put the picked bench player there, swap with the picked place, or pick it.
  const handleSlotTap = (slotId: string) => {
    if (!canEdit || wasDrag()) return;
    if (picked?.from === 'bench') {
      placeOnSlot(picked.playerId, slotId);
      setPicked(null);
    } else if (picked?.from === 'slot') {
      if (picked.slotId === slotId) {
        setPicked(null);
      } else if (assignments.some((a) => a.slotId === picked.slotId)) {
        moveBetweenSlots(picked.slotId, slotId);
        setPicked(null);
      } else {
        setPicked({ from: 'slot', slotId });
      }
    } else {
      setPicked({ from: 'slot', slotId });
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
      setPicked(null);
      if (suggestion.isComplete) {
        setAssignments(suggestion.assignments);
        notify.success('Best eleven picked', `Your strongest ${label(currentFormation)} is on the pitch.`);
      } else if (suggestion.playableFormations.length > 0) {
        // The chosen formation cannot be filled: switch to the strongest one that can.
        const best = suggestion.playableFormations[0];
        const switched = await fetchSuggestion(best);
        setCurrentFormation(best);
        setAssignments(switched.assignments);
        notify.info(
          'Formation changed',
          `Your squad cannot fill a ${label(currentFormation)}, so ${label(best)} was picked: the strongest formation it can field.`
        );
      } else {
        // No formation can be filled: place everyone who fits and say what is missing.
        setAssignments(suggestion.assignments);
        const slots = getFormationConfig(currentFormation).slots;
        const missing = suggestion.unfilledSlots.map((id) => {
          const slot = slots.find((s) => s.slotId === id);
          return slot ? slotLabel(slot) : id;
        });
        notify.error(
          'No legal eleven',
          `Your squad cannot field a legal eleven in any formation. ${label(currentFormation)} is still missing: ${missing.join(', ')}.`
        );
      }
    } catch (err: any) {
      notify.error('Auto-pick failed', err.message);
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
      notify.success('Draft saved', 'Your line-up draft is saved.');
    } catch (err: any) {
      notify.error('Save failed', err.message);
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
      setPicked(null);
      notify.success('Eleven locked', 'Your starting eleven is locked for the tournament.');
    } catch (err: any) {
      notify.error('Lock failed', err.message);
    } finally {
      setIsSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-arena-dark flex flex-col items-center justify-center p-4">
        <div className="w-14 h-14 border-4 border-hairline-soft border-t-arena-green rounded-full animate-spin mb-4" />
        <h2 className="kicker !text-sm">Loading your squad</h2>
      </div>
    );
  }

  if (error || !lineupData) {
    return (
      <div className="min-h-screen bg-arena-dark flex items-center justify-center p-4">
        <div className="max-w-md w-full border-t-4 border-arena-rose bg-arena-surface p-8">
          <Alert className="w-10 h-10 text-arena-rose mb-3" />
          <h2 className="font-display text-3xl leading-none tracking-wide text-ink">Lineup Builder Unavailable</h2>
          <p className="text-sm text-arena-muted my-4">{error || 'Could not locate team lineup.'}</p>
          <Link
            href={`/rooms/${code}`}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Room Lobby
          </Link>
        </div>
      </div>
    );
  }

  // The formation's places with their players
  const currentConfig = getFormationConfig(currentFormation);
  const assignedPlayerIds = new Set(assignments.map((a) => a.playerId));
  const pitchSlots = currentConfig.slots.map((slot) => {
    const assignment = assignments.find((a) => a.slotId === slot.slotId);
    const player = assignment ? playerMap.get(assignment.playerId) || null : null;
    const isEligible = player ? isSlotCompatible(slot, player) : true;
    return {
      slot,
      player,
      isEligible,
      eligibilityReason: isEligible
        ? undefined
        : `${player!.name} cannot play ${slot.assignedPosition}`,
    };
  });

  const hasGoalkeeper = pitchSlots.some((ps) => ps.slot.isGoalkeeper && ps.player);
  const outOfPosition = pitchSlots.filter((ps) => ps.player && !ps.isEligible).length;

  // Validation errors check
  const validationErrors: string[] = [];
  if (assignments.length !== 11) validationErrors.push(`11 players required (currently ${assignments.length} selected).`);
  if (!hasGoalkeeper) validationErrors.push('A goalkeeper is required.');
  if (outOfPosition > 0) validationErrors.push(`${outOfPosition} player(s) placed in positions they cannot play.`);
  const isCurrentLineupValid = validationErrors.length === 0;

  // What is picked or dragged right now, and the player it means
  const active: Pick | null = drag?.source ?? picked;
  const activePlayer =
    active?.from === 'bench'
      ? playerMap.get(active.playerId) ?? null
      : active?.from === 'slot'
      ? pitchSlots.find((ps) => ps.slot.slotId === active.slotId)?.player ?? null
      : null;
  const pickedSlot = picked?.from === 'slot' ? pitchSlots.find((ps) => ps.slot.slotId === picked.slotId) ?? null : null;

  const slotHighlight = (slotId: string): SlotHighlight => {
    if (picked?.from === 'slot' && picked.slotId === slotId && !drag) return 'picked';
    if (!activePlayer) return 'none';
    if (active?.from === 'slot' && active.slotId === slotId) return 'none';
    const slot = currentConfig.slots.find((s) => s.slotId === slotId)!;
    // Green: one of his own positions; faded: he cannot play it; otherwise playable at his rating there.
    if (!isSlotCompatible(slot, activePlayer)) return 'unsuited';
    return isNaturalFit(slot, activePlayer) ? 'suits' : 'none';
  };

  // The bench: everyone not on the pitch. With a place picked, those who can play it come first.
  const search = benchSearchTerm.trim().toLowerCase();
  const positionRank = (p: SquadPlayerItem) => POSITION_ORDER.indexOf(p.primaryPosition);
  const benchPlayers = Array.from(playerMap.values())
    .filter((p) => !assignedPlayerIds.has(p.playerId))
    .filter((p) => benchFilterGroup === 'ALL' || p.positionGroup === benchFilterGroup)
    .filter(
      (p) =>
        !search ||
        p.name.toLowerCase().includes(search) ||
        p.primaryPosition.toLowerCase() === search ||
        p.secondaryPosition?.toLowerCase() === search
    )
    .sort((a, b) => {
      if (pickedSlot) {
        // For the picked place: players at their own positions first, then those who can play there.
        const fitRank = (p: SquadPlayerItem) =>
          isNaturalFit(pickedSlot.slot, p) ? 0 : isSlotCompatible(pickedSlot.slot, p) ? 1 : 2;
        const fit = fitRank(a) - fitRank(b);
        if (fit !== 0) return fit;
      }
      return positionRank(a) - positionRank(b) || a.name.localeCompare(b.name);
    });
  const benchTotal = playerMap.size - assignedPlayerIds.size;

  const benchHighlight = (player: SquadPlayerItem) => {
    if (picked?.from === 'bench' && picked.playerId === player.playerId && !drag) return 'picked' as const;
    if (pickedSlot && !drag) {
      if (!isSlotCompatible(pickedSlot.slot, player)) return 'unsuited' as const;
      return isNaturalFit(pickedSlot.slot, player) ? ('suits' as const) : ('none' as const);
    }
    return 'none' as const;
  };

  // The one-line hint over the pitch while something is picked
  let hint: string | null = null;
  if (drag) {
    hint = drag.source.from === 'slot' ? 'Drop on a place to swap, or on the bench' : 'Drop on a place';
  } else if (picked?.from === 'bench' && activePlayer) {
    hint = `Tap a place for ${shortNameOf(activePlayer.name)}`;
  } else if (pickedSlot?.player) {
    hint = `Tap a place to move ${shortNameOf(pickedSlot.player.name)}, or a bench player to swap in`;
  } else if (pickedSlot) {
    hint = `Pick a bench player for ${slotLabel(pickedSlot.slot)}`;
  }

  const benchIsDropTarget = drag?.source.from === 'slot' && drag.over === 'bench';
  const draggedPlayer = drag ? activePlayer : null;

  const statusStyle =
    lineupData.status === 'LOCKED'
      ? 'bg-white text-ink'
      : lineupData.status === 'SUBMITTED'
      ? 'bg-arena-green text-white'
      : 'border border-white/30 text-white';

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="band band-pitch pitch-marks">
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <Link
              href={`/rooms/${code}/squad`}
              className="w-10 h-10 shrink-0 rounded-full border border-white/20 hover:border-white text-white flex items-center justify-center transition-colors press"
              title="Return to Squad Headquarters"
              aria-label="Return to Squad Headquarters"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <TeamCrest name={lineupData.teamName} size={40} className="hidden sm:block shrink-0" />
            <div className="min-w-0">
              <p className="kicker truncate">
                <span className="text-signal">#{code}</span> · {lineupData.teamName}
              </p>
              <h1 className="font-display text-4xl sm:text-5xl leading-[0.9] tracking-wide">Final Eleven</h1>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {!canEdit && lineupData.status !== 'LOCKED' && (
              <span className="kicker">View only</span>
            )}
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-[0.14em] font-cond flex items-center gap-1.5 ${statusStyle}`}
            >
              {lineupData.status === 'LOCKED' && <Lock className="w-3 h-3" />}
              {lineupData.status.toLowerCase()}
            </span>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
        <PhaseBannerView
          code={code}
          phase={phase}
          remainingSeconds={remainingSeconds}
          pagePhases={['SQUAD_SUBMISSION']}
        />
      </div>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
        {/* Formation and pitch */}
        <section className="lg:col-span-7 space-y-4 min-w-0">
          <FormationSelector
            currentFormation={currentFormation}
            onSelectFormation={handleSelectFormation}
            disabled={!canEdit}
          />

          <FootballPitch style={{ maxWidth: 'max(320px, calc((100dvh - 140px) / 1.38))' }}>
            {/* Tapping the grass drops the pick */}
            <div className="absolute inset-0" onClick={() => setPicked(null)} aria-hidden="true" />

            {hint && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-40 max-w-[92%] flex items-center gap-2 pl-3 pr-1 py-1 rounded-full bg-canvas text-ink text-[11px] font-semibold">
                <span className="truncate">{hint}</span>
                {!drag && (
                  <button
                    type="button"
                    onClick={() => setPicked(null)}
                    className="w-5 h-5 flex-none rounded-full bg-arena-surface hover:bg-arena-cardBorder flex items-center justify-center"
                    aria-label="Cancel"
                  >
                    <Close className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {pitchSlots.map((ps) => (
              <PitchPlayerMarker
                key={ps.slot.slotId}
                slot={ps.slot}
                player={ps.player}
                isEligible={ps.isEligible}
                eligibilityReason={ps.eligibilityReason}
                highlight={slotHighlight(ps.slot.slotId)}
                isDropTarget={Boolean(drag) && drag?.over === `slot:${ps.slot.slotId}`}
                isDragSource={drag?.source.from === 'slot' && drag.source.slotId === ps.slot.slotId}
                editable={canEdit}
                onActivate={() => handleSlotTap(ps.slot.slotId)}
                onRemove={() => sendToBench(ps.slot.slotId)}
                dragProps={dragProps({ from: 'slot', slotId: ps.slot.slotId })}
              />
            ))}
          </FootballPitch>
        </section>

        {/* Bench and lock */}
        <aside className="lg:col-span-5 space-y-4 min-w-0">
          <section
            data-drop="bench"
            className={`bg-arena-card border p-4 space-y-3 transition-colors ${
              benchIsDropTarget ? 'border-ink bg-arena-surface' : 'border-arena-cardBorder'
            }`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-xs font-bold uppercase tracking-[0.12em] font-cond text-ink">
                Bench <span className="text-arena-muted">{benchTotal}</span>
              </h2>
              <span className="text-[11px] text-arena-muted text-right">
                {benchIsDropTarget
                  ? 'Drop to send to the bench'
                  : pickedSlot
                  ? `Players who can play ${slotLabel(pickedSlot.slot)} come first`
                  : canEdit
                  ? 'Drag onto the pitch, or tap then tap a place'
                  : ''}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative sm:w-44">
                <Search className="w-3.5 h-3.5 text-arena-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Name or position"
                  value={benchSearchTerm}
                  onChange={(e) => setBenchSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-arena-surface border border-transparent rounded-full text-ink text-xs focus:outline-none focus:border-ink"
                />
              </div>
              <ScrollStrip label="Filter the bench by line" className="flex-1 min-w-0" innerClassName="gap-1.5">
                {BENCH_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setBenchFilterGroup(f.id)}
                    aria-pressed={benchFilterGroup === f.id}
                    className={`flex-none px-3 py-1.5 rounded-full text-[11px] font-bold uppercase transition-colors ${
                      benchFilterGroup === f.id ? 'bg-ink text-white' : 'bg-arena-surface text-arena-muted hover:text-ink'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </ScrollStrip>
            </div>

            {benchPlayers.length > 0 ? (
              <div className="flex gap-2 overflow-x-auto no-scrollbar snap-x snap-mandatory -mx-4 px-4 pb-1 md:mx-0 md:px-0 md:grid md:grid-cols-5 lg:grid-cols-4 md:overflow-x-visible lg:max-h-[560px] lg:overflow-y-auto lg:pr-1">
                {benchPlayers.map((player) => (
                  <BenchPlayerCard
                    key={player.playerId}
                    player={player}
                    highlight={benchHighlight(player)}
                    isDragSource={drag?.source.from === 'bench' && drag.source.playerId === player.playerId}
                    editable={canEdit}
                    onActivate={() => handleBenchTap(player.playerId)}
                    dragProps={dragProps({ from: 'bench', playerId: player.playerId })}
                    className="flex-none w-[92px] snap-start md:w-auto"
                  />
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-arena-muted">
                {benchTotal === 0 ? 'Everyone in your squad is on the pitch.' : 'No bench player matches.'}
              </p>
            )}
          </section>

          <LineupValidationPanel
            assignedCount={assignments.length}
            hasGoalkeeper={hasGoalkeeper}
            outOfPosition={outOfPosition}
            status={lineupData.status}
            isValid={isCurrentLineupValid}
            errors={validationErrors}
            isCaptain={lineupData.isCaptain}
            canEdit={canEdit}
            onAutoSuggest={handleAutoSuggest}
            onSaveDraft={handleSaveDraft}
            onSubmitFinal={handleSubmitFinal}
            lockOpen={lockOpen}
            isSaving={isSaving}
          />
        </aside>
      </main>

      {/* The card under the pointer while dragging */}
      {drag && draggedPlayer && (
        <div
          className="fixed z-[100] pointer-events-none"
          style={{ left: drag.x, top: drag.y, transform: 'translate(-50%, -65%) rotate(-4deg)' }}
        >
          <div className="w-[64px] bg-canvas outline outline-2 outline-ink shadow-[0_10px_28px_rgba(0,0,0,0.35)]">
            <div className="aspect-[5/6] overflow-hidden bg-arena-surface">
              <PlayerPhoto
                photoUrl={draggedPlayer.photoUrl}
                name={draggedPlayer.name}
                className="w-full h-full object-cover object-top"
              >
                <span className="w-full h-full flex items-center justify-center font-display text-xl text-arena-muted">
                  {initialsOf(draggedPlayer.name)}
                </span>
              </PlayerPhoto>
            </div>
            <div className="px-0.5 py-[3px] text-[10px] font-bold text-center truncate">{shortNameOf(draggedPlayer.name)}</div>
          </div>
        </div>
      )}
    </div>
  );
}
