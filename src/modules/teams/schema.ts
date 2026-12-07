import { z } from 'zod';

export const createTeamSchema = z.object({
  name: z
    .string()
    .min(2, 'Team name must be at least 2 characters')
    .max(30, 'Team name cannot exceed 30 characters')
    .trim(),
  badge: z.string().url('Invalid badge image URL').optional().or(z.literal('')),
});

export const transferCaptaincySchema = z.object({
  targetUserId: z.string().min(1, 'Target user ID is required'),
});
