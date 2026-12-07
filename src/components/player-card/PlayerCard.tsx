'use client';

import React from 'react';
import { PlayerCategory, PlayerPosition } from '@prisma/client';
import { Trophy, Shield, Zap, Sparkles, Coins } from 'lucide-react';

interface PlayerCardProps {
  player: {
    id: string;
    name: string;
    photoUrl?: string | null;
    primaryPosition: PlayerPosition | string;
    secondaryPosition?: PlayerPosition | string | null;
    nationality: string;
    overallRating?: number;
    performanceCategory?: PlayerCategory | string;
    basePrice?: number;
    age?: number;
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
          border: 'border-emerald-500/60 hover:border-emerald-400',
          badge: 'bg-emerald-500 text-arena-dark font-black',
          gradient: 'from-emerald-500/15 via-teal-900/10 to-arena-dark',
          tag: 'GOALKEEPER',
          textColor: 'text-emerald-400',
        };
      case 'CB':
      case 'LB':
      case 'RB':
      case 'LWB':
      case 'RWB':
        return {
          border: 'border-blue-500/60 hover:border-blue-400',
          badge: 'bg-blue-600 text-white font-bold',
          gradient: 'from-blue-600/15 via-blue-900/10 to-arena-dark',
          tag: 'DEFENDER',
          textColor: 'text-blue-400',
        };
      case 'CDM':
      case 'CM':
      case 'CAM':
      case 'LM':
      case 'RM':
        return {
          border: 'border-purple-500/60 hover:border-purple-400',
          badge: 'bg-purple-600 text-white font-bold',
          gradient: 'from-purple-600/15 via-purple-900/10 to-arena-dark',
          tag: 'MIDFIELDER',
          textColor: 'text-purple-400',
        };
      case 'ST':
      case 'CF':
      case 'LW':
      case 'RW':
      default:
        return {
          border: 'border-amber-500/60 hover:border-amber-400',
          badge: 'bg-amber-500 text-arena-dark font-black',
          gradient: 'from-amber-500/15 via-orange-900/10 to-arena-dark',
          tag: 'ATTACKER',
          textColor: 'text-amber-400',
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
      className={`relative rounded-2xl border bg-gradient-to-b ${style.gradient} ${style.border} transition-all duration-300 flex flex-col justify-between overflow-hidden cursor-pointer select-none group ${
        isSmall ? 'p-3 w-44' : isLarge ? 'p-6 w-80' : 'p-4 w-60'
      }`}
    >
      {/* Top Banner: Position, Role & Nationality */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-baseline gap-1.5">
            <span
              className={`font-black font-display uppercase tracking-tight leading-none ${
                isSmall ? 'text-xl' : isLarge ? 'text-3xl' : 'text-2xl'
              } ${style.textColor}`}
            >
              {player.primaryPosition}
            </span>
            {player.secondaryPosition && (
              <span className="text-[10px] uppercase font-bold text-arena-muted">
                / {player.secondaryPosition}
              </span>
            )}
          </div>
          <span className="text-[10px] uppercase font-bold text-arena-muted tracking-wider block mt-0.5">
            {player.nationality}
          </span>
        </div>

        <span
          className={`px-2 py-0.5 rounded-full text-[9px] uppercase tracking-wider ${style.badge}`}
        >
          {player.careerStatus || style.tag}
        </span>
      </div>

      {/* Center Image / Fallback Avatar */}
      <div className="my-3 flex items-center justify-center relative">
        <div
          className={`rounded-2xl bg-arena-surface/80 border border-arena-cardBorder/60 flex items-center justify-center font-display font-black text-white shadow-inner group-hover:scale-105 transition-transform ${
            isSmall ? 'w-16 h-16 text-xl' : isLarge ? 'w-28 h-28 text-4xl' : 'w-20 h-20 text-2xl'
          }`}
        >
          {player.photoUrl ? (
            <img
              src={player.photoUrl}
              alt={player.name}
              className="w-full h-full object-cover rounded-2xl"
              onError={(e) => {
                // Fallback on broken image
                (e.target as HTMLElement).style.display = 'none';
              }}
            />
          ) : (
            <span className={style.textColor}>{initials}</span>
          )}
        </div>
      </div>

      {/* Player Name */}
      <div className="text-center mb-2">
        <h4
          className={`font-black text-white font-display uppercase tracking-wide truncate ${
            isSmall ? 'text-sm' : isLarge ? 'text-lg' : 'text-base'
          }`}
        >
          {player.name}
        </h4>
        {player.activeYears ? (
          <span className="text-[10px] text-arena-muted block">
            {player.activeYears}
          </span>
        ) : player.age ? (
          <span className="text-[10px] text-arena-muted block">
            Age: <strong className="text-white">{player.age}</strong>
          </span>
        ) : null}
      </div>

      {/* Scouting Highlights Block */}
      {!isSmall && (
        <div className="p-2.5 bg-arena-dark/70 rounded-xl border border-arena-cardBorder/40 text-center mb-2.5 space-y-1">
          <div className="flex items-center justify-around text-xs">
            <div>
              <span className="text-[9px] uppercase text-arena-muted block">Role</span>
              <span className="text-[11px] font-bold text-white">{style.tag}</span>
            </div>
            {player.age && (
              <div className="border-l border-arena-cardBorder/60 pl-3">
                <span className="text-[9px] uppercase text-arena-muted block">Age</span>
                <span className="text-[11px] font-bold text-white">{player.age} yrs</span>
              </div>
            )}
            <div className="border-l border-arena-cardBorder/60 pl-3">
              <span className="text-[9px] uppercase text-arena-muted block">Status</span>
              <span className="text-[11px] font-bold text-arena-cyan">
                {player.careerStatus || 'Pro'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Base Auction Price Footer */}
      {showPrice && player.basePrice && (
        <div className="pt-2 border-t border-arena-cardBorder/60 flex items-center justify-between text-xs">
          <span className="text-[10px] uppercase text-arena-muted font-semibold flex items-center gap-1">
            <Coins className="w-3 h-3 text-arena-gold" />
            <span>Base Price</span>
          </span>
          <span className="font-black text-arena-green font-display text-sm">
            ${player.basePrice.toFixed(1)}M
          </span>
        </div>
      )}
    </div>
  );
}
