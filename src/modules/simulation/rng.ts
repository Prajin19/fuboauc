/**
 * Seeded random numbers for the match engine: the same seed gives the same match, so a replay
 * is reproducible and testable. FNV-1a hash of the seed, then a SplitMix32-style generator.
 */
export class Rng {
  private s: number;

  constructor(seed: string) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    }
    this.s = h >>> 0;
  }

  /** A number in [0, 1). */
  next(): number {
    this.s = (this.s + 0x9e3779b9) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  /** A number in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** A whole number in [min, max]. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  /** One item, chosen with probability proportional to its weight (all-zero weights: uniform). */
  weighted<T>(items: readonly T[], weight: (item: T) => number): T {
    const weights = items.map((item) => Math.max(0, weight(item)));
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return this.pick(items);
    let threshold = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      threshold -= weights[i];
      if (threshold < 0) return items[i];
    }
    return items[items.length - 1];
  }
}
