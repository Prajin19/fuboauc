'use client';

import React from 'react';
import { SquadPlayerItem } from '@/modules/squad/types';
import PlayerPhoto from '@/components/player-card/PlayerPhoto';
import { initialsOf, positionTag } from './position-style';

interface BenchPlayerCardProps {
  player: SquadPlayerItem;
  /** picked: tapped; suits / unsuited: a pitch place is picked and this player can / cannot play there. */
  highlight: 'none' | 'picked' | 'suits' | 'unsuited';
  isDragSource?: boolean;
  editable: boolean;
  onActivate: () => void;
  dragProps?: React.HTMLAttributes<HTMLDivElement>;
  className?: string;
}

/** A substitute on the bench: photo, positions and name. Tap it, or drag it onto a pitch place. */
export const BenchPlayerCard: React.FC<BenchPlayerCardProps> = ({
  player,
  highlight,
  isDragSource,
  editable,
  onActivate,
  dragProps,
  className = '',
}) => (
  <div
    role="button"
    tabIndex={editable ? 0 : -1}
    aria-pressed={highlight === 'picked'}
    aria-label={`${player.name}, ${player.primaryPosition}${player.secondaryPosition ? ` or ${player.secondaryPosition}` : ''}`}
    onClick={onActivate}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate();
      }
    }}
    {...(editable ? dragProps : {})}
    className={`group relative bg-canvas border select-none [-webkit-touch-callout:none] transition-all duration-150 ${
      editable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
    } ${
      highlight === 'picked'
        ? 'border-ink outline outline-2 outline-ink -translate-y-0.5'
        : highlight === 'suits'
        ? 'border-arena-green outline outline-2 outline-arena-green/40'
        : 'border-arena-cardBorder hover:border-ink'
    } ${highlight === 'unsuited' ? 'opacity-40' : ''} ${isDragSource ? 'opacity-30' : ''} ${className}`}
  >
    <div className="relative aspect-[5/6] overflow-hidden bg-arena-surface">
      <PlayerPhoto
        photoUrl={player.photoUrl}
        name={player.name}
        className="w-full h-full object-cover object-top pointer-events-none transition-transform duration-300 group-hover:scale-105"
      >
        <span className="w-full h-full flex items-center justify-center font-display text-2xl text-arena-muted">
          {initialsOf(player.name)}
        </span>
      </PlayerPhoto>
      <div className="absolute top-0 left-0 flex">
        <span className={`px-1 text-[10px] font-black leading-[15px] ${positionTag(player.primaryPosition)}`}>
          {player.primaryPosition}
        </span>
        {player.secondaryPosition && (
          <span className="px-1 text-[10px] font-bold leading-[15px] bg-canvas/90 text-ink">{player.secondaryPosition}</span>
        )}
      </div>
    </div>
    <p className="px-1.5 py-1 text-[11px] font-bold text-ink leading-tight truncate" title={player.name}>
      {player.name}
    </p>
  </div>
);
