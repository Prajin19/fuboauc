import { PlayerPosition, PlayerCategory } from '@prisma/client';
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
 * Price tiers by overall rating (the best of his 13 position ratings, 90-110 in the catalog): one
 * place that decides what a player costs. Every player in a tier has the same flat price, so a
 * price says which tier he is in (as the catalog's category filter does) and nothing about his
 * exact rating, which users never see. Each tier: the lowest overall it covers and its price in
 * $M; the catalog price is the opening price of his first auction lot in every auction mode,
 * unless the room was set up with flat starting prices (FLAT_STARTING_PRICE).
 */
export const PRICE_TIERS: ReadonlyArray<{ category: PlayerCategory; minOverall: number; basePrice: number }> = [
  { category: 'LEGEND', minOverall: 108, basePrice: 18 }, // 108-110
  { category: 'STAR', minOverall: 105, basePrice: 12 }, // 105-107
  { category: 'ESTABLISHED', minOverall: 101, basePrice: 6.5 }, // 101-104
  { category: 'EMERGING', minOverall: 0, basePrice: 2.5 }, // 100 and below
] as const;

/** The cheapest catalog price (the lowest tier's). */
export const MIN_PLAYER_PRICE = PRICE_TIERS[PRICE_TIERS.length - 1].basePrice;

/** His price tier and catalog price, from his overall rating. */
export function playerPriceTier(overall: number): { category: PlayerCategory; basePrice: number } {
  const tier = PRICE_TIERS.find((t) => overall >= t.minOverall) ?? PRICE_TIERS[PRICE_TIERS.length - 1];
  return { category: tier.category, basePrice: tier.basePrice };
}

/**
 * Opening price of every re-offer of an unsold player in Rush and Financial Strategy rooms,
 * from his first return on, whatever his own price.
 */
export const UNSOLD_RETURN_PRICE = 0.5;

/** Opening price of every player's first lot in a room set up with flat starting prices. */
export const FLAT_STARTING_PRICE = 0.5;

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
