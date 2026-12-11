'use client';

import React from 'react';
import { PitchSlot } from '@/modules/lineup/types';
import { SquadPlayerItem } from '@/modules/squad/types';
import { slotLabel } from '@/modules/lineup/formation.service';
import { Close, Alert, Plus } from '@/components/icons';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import { initialsOf, positionTag, shortNameOf } from './position-style';

/** How a place looks while a player or a place is picked (tapped or dragged). */
export type SlotHighlight = 'none' | 'picked' | 'suits' | 'unsuited';

interface PitchPlayerMarkerProps {
  slot: PitchSlot;
  player: SquadPlayerItem | null;
  isEligible: boolean;
  eligibilityReason?: string;
  highlight: SlotHighlight;
  /** A dragged player is over this place. */
  isDropTarget?: boolean;
  /** This place's player is being dragged away. */
  isDragSource?: boolean;
  editable: boolean;
  onActivate: () => void;
  onRemove?: () => void;
  dragProps?: React.HTMLAttributes<HTMLDivElement>;
}

/**
 * One place in the formation: an empty outline with its position, or the player's card (photo,
 * position tag, name), in the style of football game team sheets.
 */
export const PitchPlayerMarker: React.FC<PitchPlayerMarkerProps> = ({
  slot,
  player,
  isEligible,
  eligibilityReason,
  highlight,
  isDropTarget,
  isDragSource,
  editable,
  onActivate,
  onRemove,
  dragProps,
}) => {
  const label = slotLabel(slot);

  // X: 0 (left) to 100 (right); Y: 0 (own goal, bottom) to 100 (opponent goal, top).
  const style: React.CSSProperties = {
    left: `${slot.pitchCoordinateX}%`,
    bottom: `${slot.pitchCoordinateY}%`,
    transform: 'translate(-50%, 50%)',
  };

  const lifted = highlight === 'picked' || isDropTarget;
  const frame = isDropTarget
    ? 'outline outline-2 outline-white outline-offset-2'
    : highlight === 'picked'
    ? 'outline outline-2 outline-white outline-offset-2'
    : highlight === 'suits'
    ? 'outline outline-2 outline-[#4ade80] outline-offset-2'
    : '';

  return (
    <div
      style={style}
      className={`absolute z-20 transition-[opacity,transform] duration-200 ${
        highlight === 'unsuited' && !isDropTarget ? 'opacity-40' : ''
      } ${lifted ? 'z-30' : ''}`}
    >
      <div
        role="button"
        tabIndex={editable ? 0 : -1}
        aria-label={player ? `${label}: ${player.name}` : `${label}: empty`}
        aria-pressed={highlight === 'picked'}
        data-drop={`slot:${slot.slotId}`}
        onClick={onActivate}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onActivate();
          }
        }}
        {...(player && editable ? dragProps : {})}
        className={`group relative flex flex-col items-center select-none [-webkit-touch-callout:none] transition-transform duration-200 ${
          editable ? (player ? 'cursor-grab' : 'cursor-pointer') : 'cursor-default'
        } ${lifted ? 'scale-110' : editable ? 'hover:scale-105' : ''} ${isDragSource ? 'opacity-30' : ''}`}
      >
        {player ? (
          <div className={`w-[52px] sm:w-[62px] bg-canvas ${frame} ${!isEligible ? 'outline outline-2 outline-arena-rose' : ''}`}>
            <div className="relative aspect-[5/6] overflow-hidden bg-arena-surface">
              <PlayerPhoto
                photoUrl={player.photoUrl}
                name={player.name}
                className="w-full h-full object-cover object-top pointer-events-none"
              >
                <span className="w-full h-full flex items-center justify-center font-display text-xl text-arena-muted">
                  {initialsOf(player.name)}
                </span>
              </PlayerPhoto>
              <span className={`absolute top-0 left-0 px-1 text-[9px] sm:text-[10px] font-black leading-[14px] ${positionTag(label)}`}>
                {label}
              </span>
              {!isEligible && (
                <span
                  className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-arena-rose text-white flex items-center justify-center"
                  title={eligibilityReason || 'Out of position'}
                >
                  <Alert className="w-2.5 h-2.5" />
                </span>
              )}
            </div>
            <div className="px-0.5 py-[3px] text-[9px] sm:text-[10px] font-bold text-ink text-center truncate leading-tight">
              {shortNameOf(player.name)}
            </div>
          </div>
        ) : (
          <div
            className={`w-[52px] sm:w-[62px] aspect-[5/7] border-2 border-dashed flex flex-col items-center justify-center gap-1 transition-colors ${
              isDropTarget || highlight === 'picked'
                ? 'border-white bg-white/25 text-white'
                : highlight === 'suits'
                ? 'border-[#4ade80] bg-[#4ade80]/15 text-white'
                : 'border-white/45 bg-black/15 text-white/80 group-hover:border-white group-hover:text-white'
            }`}
          >
            <Plus className="w-4 h-4" />
            <span className={`px-1 text-[9px] sm:text-[10px] font-black leading-[14px] ${positionTag(label)}`}>{label}</span>
          </div>
        )}

        {/* Send the player back to the bench (shown on the picked card, and on hover with a mouse). */}
        {player && editable && onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute -top-2 -right-2 w-5 h-5 rounded-full bg-ink text-white items-center justify-center hover:bg-arena-rose transition-colors z-10 ${
              highlight === 'picked' ? 'flex' : 'hidden [@media(hover:hover)]:group-hover:flex'
            }`}
            title="Send to bench"
            aria-label={`Send ${player.name} to the bench`}
          >
            <Close className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
};
