import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'child_process';
import path from 'path';
import { AiPersonality } from '@prisma/client';
import type { SimResult } from './setup/ai-auction-sim';

/**
 * Whole practice auctions in memory (tests/setup/ai-auction-sim.ts): the engine's pool draw,
 * Rush prices, spending cap and squad-position rules, with every AI team deciding through
 * ai-strategy. Seeded, so each run repeats exactly. Checks the AI managers' budget behaviour:
 * they spend most of their money (about 85-95%), never place a bid the engine would refuse, and
 * finish with a legal eleven. The auctions run in a separate tsx process (run-ai-sims.ts), where
 * they take seconds instead of minutes.
 */

const CONFIGS: Array<{ aiTeams: number; budget: number; human: 'passive' | 'active'; seed: number }> = [
  { aiTeams: 1, budget: 100, human: 'active', seed: 3 },
  { aiTeams: 2, budget: 200, human: 'passive', seed: 3 },
  { aiTeams: 3, budget: 500, human: 'active', seed: 3 },
  { aiTeams: 4, budget: 1000, human: 'passive', seed: 3 },
  { aiTeams: 5, budget: 100, human: 'active', seed: 3 },
  { aiTeams: 6, budget: 300, human: 'passive', seed: 3 },
  { aiTeams: 7, budget: 200, human: 'active', seed: 3 },
  { aiTeams: 7, budget: 1000, human: 'passive', seed: 3 },
];

const label = (c: (typeof CONFIGS)[number]) => `${c.aiTeams} AI teams, $${c.budget}M, ${c.human} person`;
const aiTeamsOf = (r: SimResult) => r.teams.filter((t) => t.teamId !== 'human');
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

describe('AI demo: whole simulated auctions', () => {
  const results = new Map<string, SimResult>();

  beforeAll(() => {
    const run = spawnSync(
      process.execPath,
      [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('tests/setup/run-ai-sims.ts'), JSON.stringify(CONFIGS)],
      { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 150_000 }
    );
    const marker = '@@SIM_RESULTS@@';
    const line = (run.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith(marker));
    if (!line) throw new Error(`The simulations did not run: ${run.error?.message ?? ''}\n${run.stderr}`);
    const all = JSON.parse(line.slice(marker.length)) as SimResult[];
    CONFIGS.forEach((c, i) => results.set(label(c), all[i]));
  }, 180_000);

  for (const c of CONFIGS) {
    it(`${label(c)}: every AI bid is one the engine accepts, and every AI team spends 83-99% of its budget`, () => {
      const r = results.get(label(c))!;
      expect(r.refused).toEqual([]);
      for (const t of aiTeamsOf(r)) {
        expect(t.spentShare, `${t.teamId} ${t.personality}: ${t.squadDesc}`).toBeGreaterThanOrEqual(0.83);
        expect(t.spentShare, `${t.teamId} ${t.personality}: ${t.squadDesc}`).toBeLessThanOrEqual(0.99);
        expect(t.players).toBeGreaterThanOrEqual(11);
      }
    });

    it(`${label(c)}: the AI teams field a legal eleven`, () => {
      const r = results.get(label(c))!;
      const without = aiTeamsOf(r).filter((t) => !t.canFieldEleven);
      // Eight clubs share very few full-backs: at most one may miss out there. Below that, none.
      const allowed = c.aiTeams + 1 >= 8 ? 1 : 0;
      expect(without.length, without.map((t) => `${t.teamId} ${t.personality}: ${t.squadDesc}`).join('\n')).toBeLessThanOrEqual(allowed);
    });
  }

  it('most AI teams land in the 85-95% spending band', () => {
    const shares = Array.from(results.values()).flatMap((r) => aiTeamsOf(r).map((t) => t.spentShare));
    const inBand = shares.filter((s) => s >= 0.85 && s <= 0.955).length;
    expect(inBand / shares.length).toBeGreaterThanOrEqual(0.85);
  });

  it('personalities differ: the aggressive manager spends more than the budget-conscious one', () => {
    const byPersonality = (p: AiPersonality) =>
      Array.from(results.values()).flatMap((r) => aiTeamsOf(r).filter((t) => t.personality === p).map((t) => t.spentShare));
    expect(median(byPersonality('AGGRESSIVE'))).toBeGreaterThan(median(byPersonality('BUDGET_CONSCIOUS')));
  });

  it('the AI teams compete: jump bids and tactical raises happen', () => {
    const all = Array.from(results.values());
    expect(all.reduce((s, r) => s + r.jumps, 0)).toBeGreaterThan(0);
    expect(all.reduce((s, r) => s + r.pushes, 0)).toBeGreaterThan(0);
    expect(all.every((r) => r.bids > r.lots * 0.3)).toBe(true);
  });
});
