'use client';

import React, { useState } from 'react';
import { Formation } from '@prisma/client';
import { FormationCategory, FormationConfig } from '@/modules/lineup/types';
import { getAllFormations } from '@/modules/lineup/formation.service';
import { Shield, ChevronDown, Check } from 'lucide-react';

interface FormationSelectorProps {
  currentFormation: Formation;
  onSelectFormation: (formation: Formation) => void;
  disabled?: boolean;
}

export const FormationSelector: React.FC<FormationSelectorProps> = ({
  currentFormation,
  onSelectFormation,
  disabled,
}) => {
  const [activeCategory, setActiveCategory] = useState<FormationCategory>('4-DEFENDER');
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const allFormations = getAllFormations();
  const currentConfig = allFormations.find((f) => f.id === currentFormation) || allFormations[0];
  const filteredFormations = allFormations.filter((f) => f.category === activeCategory);

  return (
    <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-4 shadow-card-depth space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-white">
          <Shield className="w-4 h-4 text-arena-cyan" />
          <span className="text-xs font-bold font-display uppercase tracking-wider">
            Tactical Formation
          </span>
        </div>

        {/* Dropdown Toggle for Quick Selection */}
        <button
          type="button"
          disabled={disabled}
          onClick={() => setIsOpen(!isOpen)}
          className="px-3 py-1.5 rounded-xl bg-arena-surface border border-arena-cardBorder text-white text-xs font-bold font-mono flex items-center gap-2 hover:border-arena-cyan transition-all disabled:opacity-50"
        >
          <span className="text-arena-cyan">{currentConfig.code}</span>
          <span>{currentConfig.displayName}</span>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {/* Category Pills (4-Def, 3-Def, 5-Def) */}
      <div className="flex items-center gap-2 pt-1 border-t border-arena-cardBorder/60">
        {(['4-DEFENDER', '3-DEFENDER', '5-DEFENDER'] as FormationCategory[]).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setActiveCategory(cat)}
            className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-bold uppercase transition-all ${
              activeCategory === cat
                ? 'bg-arena-cyan text-arena-dark font-black'
                : 'bg-arena-surface/80 text-arena-muted hover:text-white'
            }`}
          >
            {cat.replace('-', ' ')}
          </button>
        ))}
      </div>

      {/* Formation Option Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {filteredFormations.map((f) => {
          const isSelected = f.id === currentFormation;
          return (
            <button
              key={f.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                onSelectFormation(f.id);
                setIsOpen(false);
              }}
              className={`p-2 rounded-xl border text-left transition-all relative flex flex-col justify-between ${
                isSelected
                  ? 'bg-arena-cyan/15 border-arena-cyan shadow-[0_0_15px_rgba(6,182,212,0.2)]'
                  : 'bg-arena-surface/60 border-arena-cardBorder/70 hover:border-white/40 hover:bg-arena-surface'
              } disabled:opacity-50`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-black text-white">{f.code}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-arena-cyan" />}
              </div>
              <span className="text-[10px] text-arena-muted truncate mt-0.5">
                {f.displayName.replace(f.code, '').trim()}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tactical Description */}
      <p className="text-[11px] text-arena-muted italic pt-1">
        {currentConfig.description}
      </p>
    </div>
  );
};
