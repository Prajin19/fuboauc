import { SimOptions, simulateDemoAuction } from './ai-auction-sim';

/**
 * Runs simulated practice auctions outside the test runner and prints their results as JSON:
 * `tsx tests/setup/run-ai-sims.ts '<SimOptions[] as JSON>'`. Used by ai-demo-simulation.test.ts:
 * inside vitest the squad-position checks (src/modules/squad/squad-positions.ts), which a whole
 * auction calls hundreds of thousands of times, run 15-30x slower than under plain tsx.
 */
const configs = JSON.parse(process.argv[2] ?? '[]') as SimOptions[];
const results = configs.map((c) => simulateDemoAuction(c));
process.stdout.write(`\n@@SIM_RESULTS@@${JSON.stringify(results)}\n`);
