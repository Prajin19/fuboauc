'use client';

import React from 'react';
import { PitchSlot, PlayerInSlot } from '@/modules/lineup/types';
import { SquadPlayerItem } from '@/modules/squad/types';
import { Shield, Plus, X, AlertTriangle } from 'lucide-react';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';

interface PitchPlayerMarkerProps {
  slot: PitchSlot;
  assignment?: PlayerInSlot;
  isSelected?: boolean;
  onSlotClick: (slot: PitchSlot) => void;
  onRemovePlayer?: (slotId: string) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent, slotId: string) => void;
}

export const PitchPlayerMarker: React.FC<PitchPlayerMarkerProps> = ({
  slot,
  assignment,
  isSelected,
  onSlotClick,
  onRemovePlayer,
  onDragOver,
  onDrop,
}) => {
  const player = assignment?.player;
  const isOccupied = Boolean(player);
  const isEligible = assignment?.isEligible ?? true;

  // Coordinate percentage placement
  // X: 0 to 100% -> CSS left: X%
  // Y: 0 (bottom/own goal) to 100% (top/opponent goal) -> CSS bottom: Y%
  const style: React.CSSProperties = {
    left: `${slot.pitchCoordinateX}%`,
    bottom: `${slot.pitchCoordinateY}%`,
    transform: 'translate(-50%, 50%)',
  };

  const categoryColor =
    slot.positionGroup === 'GOALKEEPER'
      ? 'border-emerald-400 text-emerald-300'
      : slot.positionGroup === 'DEFENDER'
      ? 'border-cyan-400 text-cyan-300'
      : slot.positionGroup === 'MIDFIELDER'
      ? 'border-purple-400 text-purple-300'
      : 'border-amber-400 text-amber-300';

  return (
    <div
      style={style}
      className="absolute z-20 group cursor-pointer select-none"
      onClick={() => onSlotClick(slot)}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver?.(e);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop?.(e, slot.slotId);
      }}
    >
      {isOccupied && player ? (
        <div className="flex flex-col items-center">
          {/* Main Tactical Card / Pin */}
          <div
            className={`relative w-11 h-11 sm:w-14 sm:h-14 rounded-full border-2 bg-gradient-to-tr from-arena-dark via-arena-card to-arena-surface shadow-lg flex items-center justify-center transition-all duration-200 group-hover:scale-110 group-hover:shadow-[0_0_20px_rgba(6,182,212,0.6)] ${
              isSelected
                ? 'ring-4 ring-arena-cyan ring-offset-2 ring-offset-arena-dark scale-110'
                : ''
            } ${
              !isEligible
                ? 'border-arena-rose ring-2 ring-arena-rose'
                : categoryColor
            }`}
          >
            {/* Player Avatar or Monogram */}
            <PlayerPhoto
              photoUrl={player.photoUrl}
              name={player.name}
              className="w-full h-full object-cover object-top rounded-full"
            >
              <span className="font-display font-black text-xs sm:text-sm text-white">
                {player.name
                  .split(' ')
                  .map((n) => n[0])
                  .slice(0, 2)
                  .join('')}
              </span>
            </PlayerPhoto>

            {/* Position Badge (Top Right) */}
            <span className="absolute -top-1.5 -right-1.5 px-1 py-0.2 rounded bg-arena-dark text-[9px] font-mono font-bold text-arena-cyan border border-arena-cardBorder">
              {slot.assignedPosition}
            </span>

            {/* Role Badge (Bottom Left) */}
            <span className="absolute -bottom-1 -left-1 px-1 py-0.2 rounded bg-arena-dark text-[9px] font-bold text-white border border-arena-cardBorder">
              {player.primaryPosition}
            </span>

            {/* Incompatible Warning Icon */}
            {!isEligible && (
              <span
                className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-arena-rose text-white flex items-center justify-center text-[10px]"
                title={assignment?.eligibilityReason || 'Ineligible position'}
              >
                <AlertTriangle className="w-2.5 h-2.5" />
              </span>
            )}

            {/* Quick Remove Button on Hover */}
            {onRemovePlayer && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemovePlayer(slot.slotId);
                }}
                className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-arena-rose text-white hidden group-hover:flex items-center justify-center shadow hover:bg-white hover:text-arena-rose transition-all z-30"
                title="Remove from pitch"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Player Name Pill */}
          <div className="mt-1 px-2 py-0.5 rounded-full bg-arena-dark/90 backdrop-blur-sm border border-arena-cardBorder/80 text-[10px] sm:text-[11px] font-bold text-white max-w-[80px] sm:max-w-[100px] truncate text-center shadow">
            {player.name.split(' ').pop()}
          </div>
        </div>
      ) : (
        /* Empty Slot */
        <div className="flex flex-col items-center">
          <div
            className={`w-10 h-10 sm:w-12 sm:h-12 rounded-full border-2 border-dashed border-white/40 bg-arena-dark/70 hover:border-arena-cyan hover:bg-arena-cyan/20 flex items-center justify-center text-white/60 hover:text-white transition-all duration-200 group-hover:scale-110 shadow-md ${
              isSelected ? 'border-arena-cyan bg-arena-cyan/20 ring-2 ring-arena-cyan' : ''
            }`}
          >
            <Plus className="w-4 h-4" />
          </div>

          <div className="mt-1 px-1.5 py-0.5 rounded bg-arena-dark/80 text-[9px] font-mono font-bold text-white/80 border border-white/20">
            {slot.assignedPosition}
          </div>
        </div>
      )}
    </div>
  );
};
