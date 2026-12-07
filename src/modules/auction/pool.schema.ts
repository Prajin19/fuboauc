import { z } from 'zod';

/**
 * Validated options for POST /api/rooms/[code]/pool (admin re-roll).
 * Bounds prevent oversized or malformed requests; unknown keys are rejected.
 */
export const poolGenerationOptionsSchema = z
  .object({
    totalRounds: z.number().int().min(1).max(30).optional(),
    playersPerRound: z.number().int().min(1).max(20).optional(),
    seed: z.string().trim().min(1).max(64).optional(),
    roundComposition: z
      .object({
        goalkeepers: z.number().int().min(0).max(20).optional(),
        defenders: z.number().int().min(0).max(20).optional(),
        midfielders: z.number().int().min(0).max(20).optional(),
        attackers: z.number().int().min(0).max(20).optional(),
      })
      .strict()
      .optional(),
    categoryWeights: z
      .object({
        LEGEND: z.number().min(0).max(100).optional(),
        STAR: z.number().min(0).max(100).optional(),
        ESTABLISHED: z.number().min(0).max(100).optional(),
        EMERGING: z.number().min(0).max(100).optional(),
        AVERAGE: z.number().min(0).max(100).optional(),
        LOWER: z.number().min(0).max(100).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type PoolGenerationOptions = z.infer<typeof poolGenerationOptionsSchema>;
