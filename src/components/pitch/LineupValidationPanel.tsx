'use client';

import React from 'react';
import { TacticalStrengthStats, LineupStatus } from '@/modules/lineup/types';
import {
  Shield,
  Activity,
  Award,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Save,
  Lock,
  Layers,
} from 'lucide-react';

interface LineupValidationPanelProps {
  stats: TacticalStrengthStats;
  assignedCount: number;
  status: LineupStatus;
  isValid: boolean;
  errors: string[];
  warnings: string[];
  isCaptain: boolean;
  canEdit: boolean;
  onAutoSuggest: () => void;
  onSaveDraft: () => void;
  onSubmitFinal: () => void;
  /** Lock Eleven is available (squad submission). */
  lockOpen?: boolean;
  isSaving?: boolean;
}

export const LineupValidationPanel: React.FC<LineupValidationPanelProps> = ({
  stats,
  assignedCount,
  status,
  isValid,
  errors,
  warnings,
  isCaptain,
  canEdit,
  onAutoSuggest,
  onSaveDraft,
  onSubmitFinal,
  lockOpen = true,
  isSaving,
}) => {
  const isLocked = status === 'LOCKED';
  const isSubmitted = status === 'SUBMITTED';

  return (
    <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-card-depth space-y-5">
      {/* Header & Status Badge */}
      <div className="flex items-center justify-between border-b border-arena-cardBorder/60 pb-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-arena-cyan" />
          <h3 className="text-xs font-bold font-display uppercase tracking-wider text-white">
            Tactical Analysis
          </h3>
        </div>

        <span
          className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border flex items-center gap-1 ${
            isLocked
              ? 'bg-arena-rose/20 text-arena-rose border-arena-rose/40'
              : isSubmitted
              ? 'bg-arena-green/20 text-arena-green border-arena-green/40 shadow-green-glow'
              : 'bg-arena-gold/20 text-arena-gold border-arena-gold/40'
          }`}
        >
          {isLocked && <Lock className="w-3 h-3" />}
          {isSubmitted && <CheckCircle2 className="w-3 h-3" />}
          <span>{status}</span>
        </span>
      </div>

      {/* Starting XI Formation & Coverage */}
      <div className="grid grid-cols-2 gap-3 bg-arena-dark/70 p-3.5 rounded-xl border border-arena-cardBorder">
        <div>
          <span className="text-[10px] text-arena-muted uppercase font-bold block">
            Starting XI Slots
          </span>
          <span className="text-3xl font-black font-display text-white">
            {assignedCount} / 11
          </span>
        </div>
        <div>
          <span className="text-[10px] text-arena-muted uppercase font-bold block">
            Goalkeeper
          </span>
          <span className={`text-xl font-black font-display ${stats.goalkeeperRating > 0 ? 'text-arena-green' : 'text-arena-rose'}`}>
            {stats.goalkeeperRating > 0 ? 'ASSIGNED' : 'REQUIRED'}
          </span>
        </div>
      </div>

      {/* Sector Positional Balance */}
      <div className="space-y-2.5 pt-1">
        <div>
          <div className="flex justify-between text-[11px] font-bold text-arena-muted mb-1">
            <span>DEFENDERS</span>
            <span className="text-white font-mono">{stats.defensiveRating} Selected</span>
          </div>
          <div className="w-full bg-arena-dark rounded-full h-2 overflow-hidden border border-arena-cardBorder/40">
            <div
              className="bg-arena-cyan h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, (stats.defensiveRating / 4) * 100)}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-[11px] font-bold text-arena-muted mb-1">
            <span>MIDFIELDERS</span>
            <span className="text-white font-mono">{stats.midfieldRating} Selected</span>
          </div>
          <div className="w-full bg-arena-dark rounded-full h-2 overflow-hidden border border-arena-cardBorder/40">
            <div
              className="bg-arena-gold h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, (stats.midfieldRating / 4) * 100)}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-[11px] font-bold text-arena-muted mb-1">
            <span>ATTACKERS</span>
            <span className="text-white font-mono">{stats.attackingRating} Selected</span>
          </div>
          <div className="w-full bg-arena-dark rounded-full h-2 overflow-hidden border border-arena-cardBorder/40">
            <div
              className="bg-arena-green h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, (stats.attackingRating / 3) * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Starting XI Checklist */}
      <div className="p-3 bg-arena-surface/80 rounded-xl border border-arena-cardBorder space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-arena-muted">Players Selected:</span>
          <span
            className={`font-mono font-bold ${
              assignedCount === 11 ? 'text-arena-green' : 'text-arena-gold'
            }`}
          >
            {assignedCount} / 11
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-arena-muted">Goalkeeper Assigned:</span>
          <span
            className={`font-mono font-bold ${
              stats.goalkeeperRating > 0 ? 'text-arena-green' : 'text-arena-rose'
            }`}
          >
            {stats.goalkeeperRating > 0 ? 'YES (1/1)' : 'MISSING'}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-arena-muted">Tactical Legitimacy:</span>
          <span
            className={`font-bold uppercase ${
              isValid ? 'text-arena-green' : 'text-arena-rose'
            }`}
          >
            {isValid ? 'VERIFIED' : 'PENDING FIX'}
          </span>
        </div>
      </div>

      {/* Validation Errors Box */}
      {errors.length > 0 && (
        <div className="p-3 bg-arena-rose/10 border border-arena-rose/40 rounded-xl text-arena-rose text-xs space-y-1.5">
          <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-[10px]">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>Submission Disqualifications:</span>
          </div>
          <ul className="list-disc list-inside space-y-0.5 text-[11px] opacity-90">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {isLocked && (
        <div className="p-3 rounded-xl bg-arena-rose/10 border border-arena-rose/30 text-[11px] text-arena-rose flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>Locked. This is your final eleven for the tournament and it cannot be changed.</span>
        </div>
      )}

      {/* Action Buttons */}
      <div className="space-y-2 pt-2 border-t border-arena-cardBorder/60">
        <button
          type="button"
          onClick={onAutoSuggest}
          disabled={!canEdit || isSaving}
          className="w-full py-2.5 px-4 bg-arena-surface hover:bg-arena-cardBorder border border-arena-cardBorder hover:border-arena-cyan text-arena-cyan font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 disabled:opacity-40"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Auto-Pick Optimal XI</span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onSaveDraft}
            disabled={!canEdit || isSaving}
            className="py-2.5 px-3 bg-arena-dark hover:bg-arena-surface border border-arena-cardBorder text-white font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Draft</span>
          </button>

          <button
            type="button"
            onClick={onSubmitFinal}
            disabled={!canEdit || !isCaptain || !isValid || !lockOpen || isSaving}
            className="py-2.5 px-3 bg-arena-cyan hover:bg-white text-arena-dark font-black rounded-xl text-xs uppercase tracking-wider transition-all shadow-cyan-glow flex items-center justify-center gap-1.5 disabled:opacity-40"
            title={
              isLocked
                ? 'Your eleven is locked'
                : !isCaptain
                ? 'Only the team captain can lock the starting eleven'
                : !lockOpen
                ? 'You can lock your eleven once trading has closed'
                : !isValid
                ? 'Fix all validation disqualifications before locking'
                : 'Lock your final eleven'
            }
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{isLocked ? 'Locked' : 'Lock Eleven'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
