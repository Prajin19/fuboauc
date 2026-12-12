'use client';

import React from 'react';
import { Formation } from '@prisma/client';
import { FormationConfig } from '@/modules/lineup/types';
import { getAllFormations, slotLabel } from '@/modules/lineup/formation.service';
import { ScrollStrip } from '@/components/common/ScrollStrip';
import { GROUP_DOT, positionGroupOf } from './position-style';

interface FormationSelectorProps {
  currentFormation: Formation;
  onSelectFormation: (formation: Formation) => void;
  disabled?: boolean;
}

/** A small diagram of a formation: one dot per place, coloured by line. */
function FormationDiagram({ config }: { config: FormationConfig }) {
  return (
    <svg viewBox="0 0 100 138" className="w-full h-full" aria-hidden="true">
      <rect x="0" y="0" width="100" height="138" fill="#0d2818" />
      <rect x="6" y="6" width="88" height="126" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
      <line x1="6" y1="69" x2="94" y2="69" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
      <rect x="28" y="108" width="44" height="24" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
      {config.slots.map((slot) => (
        <circle
          key={slot.slotId}
          cx={6 + (slot.pitchCoordinateX / 100) * 88}
          cy={6 + ((100 - slot.pitchCoordinateY) / 100) * 126}
          r="6.5"
          fill={GROUP_DOT[positionGroupOf(slotLabel(slot))]}
        />
      ))}
    </svg>
  );
}

/** The built-in formations as a row of tiles; picking one moves the players onto its places. */
export const FormationSelector: React.FC<FormationSelectorProps> = ({ currentFormation, onSelectFormation, disabled }) => {
  const formations = getAllFormations();
  const current = formations.find((f) => f.id === currentFormation) || formations[0];

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xs font-bold uppercase tracking-[0.12em] font-cond text-ink">Formation</h2>
        <p className="text-xs text-arena-muted truncate">
          <span className="font-bold text-ink">{current.code}</span> {current.displayName.replace(current.code, '').trim()}
        </p>
      </div>

      <ScrollStrip label="Formations" innerClassName="gap-2 py-1">
        {formations.map((f) => {
          const selected = f.id === currentFormation;
          return (
            <button
              key={f.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelectFormation(f.id)}
              aria-pressed={selected}
              title={f.displayName}
              className={`flex-none w-[68px] p-1 border transition-all duration-150 disabled:cursor-not-allowed ${
                selected
                  ? 'bg-ink border-ink text-white'
                  : 'bg-canvas border-arena-cardBorder text-ink hover:border-ink disabled:opacity-50'
              }`}
            >
              <span className="block w-full aspect-[100/138]">
                <FormationDiagram config={f} />
              </span>
              <span className="block mt-1 text-[11px] font-black tracking-wide">{f.code}</span>
            </button>
          );
        })}
      </ScrollStrip>

      <p className="text-[11px] text-arena-muted">{current.description}</p>
    </div>
  );
};
