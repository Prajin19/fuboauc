'use client';

import React from 'react';
import { LineupStatus } from '@/modules/lineup/types';
import { Check, Alert, Lock, Spinner } from '@/components/icons';

interface LineupValidationPanelProps {
  assignedCount: number;
  hasGoalkeeper: boolean;
  /** Players standing in a place they cannot play. */
  outOfPosition: number;
  status: LineupStatus;
  isValid: boolean;
  errors: string[];
  isCaptain: boolean;
  canEdit: boolean;
  onAutoSuggest: () => void;
  onSaveDraft: () => void;
  onSubmitFinal: () => void;
  /** Lock Eleven is available (squad submission). */
  lockOpen?: boolean;
  isSaving?: boolean;
}

function CheckRow({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="flex items-center gap-2 text-xs text-arena-muted">
        <span
          className={`w-4 h-4 rounded-full flex items-center justify-center ${
            ok ? 'bg-arena-green text-white' : 'bg-arena-rose text-white'
          }`}
        >
          {ok ? <Check className="w-2.5 h-2.5" /> : <Alert className="w-2.5 h-2.5" />}
        </span>
        {label}
      </span>
      <span className={`text-xs font-bold ${ok ? 'text-ink' : 'text-arena-rose'}`}>{value}</span>
    </li>
  );
}

/** Whether the eleven can be locked, and the buttons to fill, save and lock it. */
export const LineupValidationPanel: React.FC<LineupValidationPanelProps> = ({
  assignedCount,
  hasGoalkeeper,
  outOfPosition,
  status,
  isValid,
  errors,
  isCaptain,
  canEdit,
  onAutoSuggest,
  onSaveDraft,
  onSubmitFinal,
  lockOpen = true,
  isSaving,
}) => {
  const isLocked = status === 'LOCKED';

  const lockHint = isLocked
    ? 'This is your final eleven for the tournament.'
    : !isCaptain
    ? 'Only the team captain can lock the eleven.'
    : !lockOpen
    ? 'You can lock your eleven once trading has closed.'
    : !isValid
    ? 'Fix the items above to lock your eleven.'
    : 'Locking makes this eleven final for the tournament.';

  return (
    <div className="bg-arena-card border border-arena-cardBorder p-4 space-y-3">
      <ul className="divide-y divide-arena-cardBorder">
        <CheckRow ok={assignedCount === 11} label="Players on the pitch" value={`${assignedCount} / 11`} />
        <CheckRow ok={hasGoalkeeper} label="Goalkeeper" value={hasGoalkeeper ? 'In goal' : 'Missing'} />
        <CheckRow
          ok={outOfPosition === 0}
          label="Everyone in a position they play"
          value={outOfPosition === 0 ? 'Yes' : `${outOfPosition} out of position`}
        />
      </ul>

      {errors.length > 0 && !isLocked && (
        <ul className="text-[11px] text-arena-rose space-y-0.5">
          {errors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      )}

      <div className="space-y-2 pt-1">
        <button
          type="button"
          onClick={onAutoSuggest}
          disabled={!canEdit || isSaving}
          className="w-full py-2.5 px-4 border border-ink text-ink font-bold rounded-full text-xs uppercase tracking-[0.12em] font-cond hover:bg-ink hover:text-white transition-colors flex items-center justify-center gap-2 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink"
        >
          {isSaving && <Spinner className="w-3.5 h-3.5 animate-spin" />}
          <span>Auto-pick best eleven</span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onSaveDraft}
            disabled={!canEdit || isSaving}
            className="py-2.5 px-3 bg-arena-surface hover:bg-arena-cardBorder text-ink font-bold rounded-full text-xs uppercase tracking-[0.12em] font-cond transition-colors disabled:opacity-40"
          >
            Save draft
          </button>
          <button
            type="button"
            onClick={onSubmitFinal}
            disabled={!canEdit || !isCaptain || !isValid || !lockOpen || isSaving}
            className="py-2.5 px-3 bg-ink hover:opacity-80 text-white font-bold rounded-full text-xs uppercase tracking-[0.12em] font-cond transition-opacity flex items-center justify-center gap-1.5 disabled:opacity-30"
            title={lockHint}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{isLocked ? 'Locked' : 'Lock eleven'}</span>
          </button>
        </div>
        <p className={`text-[11px] ${isLocked ? 'text-arena-rose' : 'text-arena-muted'}`}>{lockHint}</p>
      </div>
    </div>
  );
};
