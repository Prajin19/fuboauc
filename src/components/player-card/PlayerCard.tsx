'use client';

import React from 'react';
import { PlayerCategory, PlayerPosition } from '@prisma/client';
import PlayerPhoto from './PlayerPhoto';

interface PlayerCardProps {
  player: {
    id: string;
    name: string;
    photoUrl?: string | null;
    primaryPosition: PlayerPosition | string;
    secondaryPosition?: PlayerPosition | string | null;
    nationality?: string | null;
    performanceCategory?: PlayerCategory | string;
    basePrice?: number;
    age?: number | null;
    bio?: string;
    activeYears?: string | null;
    careerStatus?: string;
  };
  size?: 'sm' | 'md' | 'lg';
  showPrice?: boolean;
  onClick?: () => void;
}

export default function PlayerCard({
  player,
  size = 'md',
  showPrice = true,
  onClick,
}: PlayerCardProps) {
  // Position theme styling
  const getPositionStyles = (pos: string) => {
    switch (pos) {
      case 'GK':
        return {
          border: 'border-arena-cardBorder hover:border-ink',
          badge: 'bg-arena-green text-arena-dark font-black',
          gradient: 'bg-arena-card',
          tag: 'GOALKEEPER',
          textColor: 'text-arena-green',
        };
      case 'CB':
      case 'LB':
      case 'RB':
      case 'LWB':
      case 'RWB':
        return {
          border: 'border-arena-cardBorder hover:border-ink',
          badge: 'bg-arena-gold text-white font-bold',
          gradient: 'bg-arena-card',
          tag: 'DEFENDER',
          textColor: 'text-arena-gold',
        };
      case 'DMF':
      case 'CMF':
      case 'AMF':
      case 'LMF':
      case 'RMF':
        return {
          border: 'border-arena-cardBorder hover:border-ink',
          badge: 'bg-arena-purple text-white font-bold',
          gradient: 'bg-arena-card',
          tag: 'MIDFIELDER',
          textColor: 'text-arena-purple',
        };
      case 'CF':
      case 'SS':
      case 'LWF':
      case 'RWF':
      default:
        return {
          border: 'border-arena-cardBorder hover:border-ink',
          badge: 'bg-arena-gold text-arena-dark font-black',
          gradient: 'bg-arena-card',
          tag: 'ATTACKER',
          textColor: 'text-arena-gold',
        };
    }
  };

  const style = getPositionStyles(player.primaryPosition);

  // Initials for avatar
  const initials = player.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const isSmall = size === 'sm';
  const isLarge = size === 'lg';

  return (
    <div
      onClick={onClick}
      className={`relative bg-arena-surface notch lift flex flex-col overflow-hidden cursor-pointer select-none group ${
        isSmall ? 'w-44' : isLarge ? 'w-80' : 'w-60'
      }`}
    >
      {/* Portrait: photo, position like a shirt number, nationality and status */}
      <div className={`relative bg-pitch-2 overflow-hidden flex items-center justify-center ${isSmall ? 'h-36' : isLarge ? 'h-72' : 'h-52'}`}>
        <PlayerPhoto
          photoUrl={player.photoUrl}
          name={player.name}
          className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
        >
          <span className={`font-display text-white/25 ${isSmall ? 'text-4xl' : isLarge ? 'text-7xl' : 'text-6xl'}`}>{initials}</span>
        </PlayerPhoto>

        {/* Top Banner: Position, Role & Nationality */}
        <div className="absolute top-2 left-3 right-3 flex items-start justify-between">
          <div>
            <div className="flex items-baseline gap-1.5">
              <span
                className={`font-display leading-none text-white drop-shadow-[0_1px_0_rgba(0,0,0,.45)] ${
                  isSmall ? 'text-3xl' : isLarge ? 'text-5xl' : 'text-4xl'
                }`}
              >
                {player.primaryPosition}
              </span>
              {player.secondaryPosition && (
                <span className="font-cond text-[11px] uppercase font-bold text-white/80">
                  / {player.secondaryPosition}
                </span>
              )}
            </div>
          </div>

          <span className={`px-2 py-0.5 rounded-full text-[10px] uppercase tracking-[0.12em] font-cond ${style.badge}`}>
            {player.careerStatus || style.tag}
          </span>
        </div>
        {player.nationality && (
          <span className="absolute bottom-0 left-0 px-2 py-1 bg-ink font-cond text-[10px] font-bold uppercase tracking-[0.14em] text-white">
            {player.nationality}
          </span>
        )}
      </div>

      <div className={`flex-1 flex flex-col ${isSmall ? 'px-2.5 py-2.5' : 'px-3.5 py-3'}`}>
        {/* Player Name */}
        <h4
          className={`font-display leading-[0.95] tracking-wide text-ink truncate group-hover:text-arena-green transition-colors ${
            isSmall ? 'text-lg' : isLarge ? 'text-3xl' : 'text-2xl'
          }`}
        >
          {player.name}
        </h4>
        {player.activeYears ? (
          <span className="text-[11px] text-arena-muted block mt-0.5">
            {player.activeYears}
          </span>
        ) : player.age ? (
          <span className="text-[11px] text-arena-muted block mt-0.5">
            Age: <strong className="text-ink">{player.age}</strong>
          </span>
        ) : null}

        {/* Scouting Highlights Block */}
        {!isSmall && (
          <dl className="grid grid-cols-3 border-t border-hairline-soft mt-3 pt-2 font-cond">
            <div>
              <dt className="text-[10px] uppercase tracking-[0.1em] font-semibold text-arena-muted">Role</dt>
              <dd className={`text-xs font-bold ${style.textColor}`}>{style.tag}</dd>
            </div>
            {player.age && (
              <div>
                <dt className="text-[10px] uppercase tracking-[0.1em] font-semibold text-arena-muted">Age</dt>
                <dd className="text-xs font-bold text-ink">{player.age} yrs</dd>
              </div>
            )}
            <div>
              <dt className="text-[10px] uppercase tracking-[0.1em] font-semibold text-arena-muted">Status</dt>
              <dd className="text-xs font-bold text-ink">
                {player.careerStatus || 'Pro'}
              </dd>
            </div>
          </dl>
        )}

        {/* Base Auction Price Footer */}
        {showPrice && player.basePrice && (
          <div className="mt-auto pt-2 flex items-end justify-between">
            <span className="font-cond text-[10px] uppercase tracking-[0.1em] text-arena-muted font-semibold">
              Base Price
            </span>
            <span className={`font-display leading-none text-arena-green ${isSmall ? 'text-xl' : 'text-2xl'}`}>
              ${player.basePrice.toFixed(1)}M
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
