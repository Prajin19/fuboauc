'use client';

import React from 'react';
import { PitchSlot, PlayerInSlot } from '@/modules/lineup/types';
import { PitchPlayerMarker } from './PitchPlayerMarker';

interface FootballPitchProps {
  slots: PlayerInSlot[];
  selectedSlotId?: string | null;
  onSlotClick: (slot: PitchSlot) => void;
  onRemovePlayer?: (slotId: string) => void;
  onDropPlayerOnSlot?: (playerId: string, slotId: string) => void;
}

export const FootballPitch: React.FC<FootballPitchProps> = ({
  slots,
  selectedSlotId,
  onSlotClick,
  onRemovePlayer,
  onDropPlayerOnSlot,
}) => {
  const handleDrop = (e: React.DragEvent, slotId: string) => {
    const playerId = e.dataTransfer.getData('text/plain');
    if (playerId && onDropPlayerOnSlot) {
      onDropPlayerOnSlot(playerId, slotId);
    }
  };

  return (
    <div className="relative w-full max-w-2xl mx-auto aspect-[1/1.38] rounded-3xl overflow-hidden border-4 border-slate-700/60 shadow-[0_20px_50px_rgba(0,0,0,0.8)] bg-[#0d2818] select-none">
      {/* Stadium Grass Striping (Mowing Lines) */}
      <div className="absolute inset-0 flex flex-col pointer-events-none opacity-40">
        {Array.from({ length: 10 }).map((_, i) => (
          <div
            key={i}
            className={`flex-1 ${i % 2 === 0 ? 'bg-emerald-950/40' : 'bg-emerald-900/10'}`}
          />
        ))}
      </div>

      {/* SVG Pitch Markings */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 100 138"
        preserveAspectRatio="none"
      >
        {/* Pitch Outer Line */}
        <rect
          x="4"
          y="4"
          width="92"
          height="130"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Halfway Line */}
        <line
          x1="4"
          y1="69"
          x2="96"
          y2="69"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Center Circle */}
        <circle
          cx="50"
          cy="69"
          r="12"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Center Spot */}
        <circle cx="50" cy="69" r="0.8" fill="rgba(255,255,255,0.5)" />

        {/* BOTTOM GOAL / DEFENDING HALF */}
        {/* Bottom Penalty Box (18-yard box) */}
        <rect
          x="22"
          y="110"
          width="56"
          height="24"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Bottom 6-yard Goal Box */}
        <rect
          x="35"
          y="126"
          width="30"
          height="8"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Bottom Penalty Spot */}
        <circle cx="50" cy="120" r="0.8" fill="rgba(255,255,255,0.5)" />

        {/* Bottom Penalty Arc (D-box) */}
        <path
          d="M 40 110 A 10 10 0 0 1 60 110"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Bottom Goal Post */}
        <rect
          x="44"
          y="134"
          width="12"
          height="3"
          fill="rgba(255,255,255,0.15)"
          stroke="rgba(255,255,255,0.5)"
          strokeWidth="0.6"
        />

        {/* TOP GOAL / OPPONENT HALF */}
        {/* Top Penalty Box */}
        <rect
          x="22"
          y="4"
          width="56"
          height="24"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Top 6-yard Goal Box */}
        <rect
          x="35"
          y="4"
          width="30"
          height="8"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Top Penalty Spot */}
        <circle cx="50" cy="18" r="0.8" fill="rgba(255,255,255,0.5)" />

        {/* Top Penalty Arc */}
        <path
          d="M 40 28 A 10 10 0 0 0 60 28"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.8"
        />

        {/* Top Goal Post */}
        <rect
          x="44"
          y="1"
          width="12"
          height="3"
          fill="rgba(255,255,255,0.15)"
          stroke="rgba(255,255,255,0.5)"
          strokeWidth="0.6"
        />

        {/* Corner Arcs */}
        <path d="M 4 8 A 4 4 0 0 0 8 4" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
        <path d="M 96 8 A 4 4 0 0 1 92 4" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
        <path d="M 4 130 A 4 4 0 0 1 8 134" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
        <path d="M 96 130 A 4 4 0 0 0 92 134" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
      </svg>

      {/* Render All 11 Formation Slots */}
      <div className="absolute inset-0">
        {slots.map((item) => (
          <PitchPlayerMarker
            key={item.slot.slotId}
            slot={item.slot}
            assignment={item}
            isSelected={selectedSlotId === item.slot.slotId}
            onSlotClick={onSlotClick}
            onRemovePlayer={onRemovePlayer}
            onDrop={handleDrop}
          />
        ))}
      </div>
    </div>
  );
};
