import { PlayerPosition, PlayerCategory, AuctionMode } from '@prisma/client';
import { POSITION_TO_GROUP, PositionGroup } from './types';

export function isPlayerEligibleForPosition(
  player: { primaryPosition: PlayerPosition; secondaryPosition?: PlayerPosition | null },
  targetPosition: PlayerPosition
): boolean {
  if (player.primaryPosition === targetPosition) return true;
  if (player.secondaryPosition === targetPosition) return true;
  return false;
}

export function isPlayerEligibleForGroup(
  player: { primaryPosition: PlayerPosition; secondaryPosition?: PlayerPosition | null },
  targetGroup: PositionGroup
): boolean {
  const primaryGroup = POSITION_TO_GROUP[player.primaryPosition];
  if (primaryGroup === targetGroup) return true;

  if (player.secondaryPosition) {
    const secondaryGroup = POSITION_TO_GROUP[player.secondaryPosition];
    if (secondaryGroup === targetGroup) return true;
  }

  return false;
}

/**
 * Calculates a fair, realistic base auction price based on overall rating,
 * performance category, position scarcity, and team purse scale ($M).
 */
export function calculateBasePrice(
  rating: number,
  category: PlayerCategory,
  purseScale: number = 100.0
): number {
  // Scaling factor relative to default $100M purse
  const multiplier = purseScale / 100.0;

  let base = 1.0;

  switch (category) {
    case 'LEGEND':
      // Rating 90-98 -> $12M to $20M
      base = 12.0 + Math.max(0, rating - 90) * 1.0;
      break;

    case 'STAR':
      // Rating 88-95 -> $9M to $16M
      base = 9.0 + Math.max(0, rating - 88) * 1.0;
      break;

    case 'ESTABLISHED':
      // Rating 80-87 -> $4.5M to $9M
      base = 4.5 + Math.max(0, rating - 80) * 0.6;
      break;

    case 'EMERGING':
      // Rating 75-84 with high future potential -> $3.0M to $7.5M
      base = 3.0 + Math.max(0, rating - 75) * 0.5;
      break;

    case 'AVERAGE':
      // Rating 70-79 -> $1.0M to $3.5M
      base = 1.0 + Math.max(0, rating - 70) * 0.25;
      break;

    case 'LOWER':
      // Rating 60-69 -> $0.5M to $1.5M
      base = 0.5 + Math.max(0, rating - 60) * 0.1;
      break;

    default:
      base = Math.max(0.5, (rating - 50) * 0.2);
  }

  // Round to nearest 0.5M for clean bidding
  const calculated = Math.round(base * multiplier * 2) / 2;
  return Math.max(0.5, calculated);
}

/**
 * Derives the appropriate PlayerCategory based on overall numerical rating.
 */
export function deriveCategoryFromRating(rating: number): PlayerCategory {
  if (rating >= 90) return 'LEGEND';
  if (rating >= 88) return 'STAR';
  if (rating >= 80) return 'ESTABLISHED';
  if (rating >= 75) return 'EMERGING';
  if (rating >= 70) return 'AVERAGE';
  return 'LOWER';
}

/**
 * Returns the unscaled base tier price for a given rating under Rush Auction or Financial Strategy.
 */
export function getBaseTierPrice(rating: number, mode: AuctionMode): number {
  if (mode === 'RUSH') {
    if (rating >= 95) return 5.0;
    if (rating >= 90) return 4.0;
    if (rating >= 85) return 3.0;
    if (rating >= 80) return 2.0;
    if (rating >= 75) return 1.5;
    if (rating >= 70) return 1.0;
    return 0.5;
  }

  if (mode === 'FINANCIAL_STRATEGY') {
    if (rating >= 95) return 10.0;
    if (rating >= 90) return 8.0;
    if (rating >= 85) return 6.0;
    if (rating >= 80) return 4.0;
    if (rating >= 75) return 2.5;
    if (rating >= 70) return 1.5;
    return 0.5;
  }

  return 1.0;
}

/**
 * Calculates starting price for new auction modes with configuration-based scaling.
 * S = (Initial Purse / Squad Target) / (100 / 15)
 * Scaled Starting Price = Base Tier Price * S (rounded to nearest $0.5M, min floor $0.5M).
 */
export function calculateModeBasePrice(
  rating: number,
  mode: AuctionMode,
  initialPurse: number = 100.0,
  squadTarget: number = 15
): number {
  const baseTierPrice = getBaseTierPrice(rating, mode);
  const target = squadTarget > 0 ? squadTarget : 15;
  const purse = initialPurse > 0 ? initialPurse : 100.0;

  const S = (purse / target) / (100.0 / 15.0);
  const scaled = baseTierPrice * S;

  const rounded = Math.round(scaled * 2) / 2;
  return Math.max(0.5, rounded);
}

/**
 * Opening price of every re-offer of an unsold player in Rush and Financial Strategy rooms,
 * from his first return on, whatever his own price.
 */
export const UNSOLD_RETURN_PRICE = 0.5;

/**
 * Calculates progressive discounted starting price for unsold player returns.
 * Schedule:
 * - Return 0 (first appearance): 100%
 * - Return 1: 80% (0.8)
 * - Return 2: 64% (0.64)
 * - Return 3: 51.2% (0.512)
 * - Return k: 0.8^k
 * Always calculated from original base price snapshot (never compounded from rounded prices).
 * Rounded to nearest $0.5M, minimum floor $0.5M.
 */
export function calculateUnsoldDiscountedPrice(originalBasePrice: number, returnCount: number): number {
  if (returnCount <= 0) {
    return Math.max(0.5, Math.round(originalBasePrice * 2) / 2);
  }
  const factor = Math.pow(0.8, returnCount);
  const unrounded = originalBasePrice * factor;
  const rounded = Math.round(unrounded * 2) / 2;
  return Math.max(0.5, rounded);
}
