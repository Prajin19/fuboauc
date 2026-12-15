import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ThemePreference, parseThemePreference } from '@/lib/theme/preference';

/** The preference table is not there yet (its migration has not been applied to this database). */
export class ThemeStoreUnavailableError extends Error {
  constructor() {
    super('Theme preferences are not available on this server yet');
  }
}

function isMissingTable(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2021' || err.code === 'P2022');
}

/** The user's saved theme, or null when they have never saved one (or it no longer exists, e.g. a removed club). */
export async function getThemePreference(userId: string): Promise<ThemePreference | null> {
  try {
    const row = await prisma.userPreference.findUnique({ where: { userId }, select: { theme: true } });
    return row ? parseThemePreference(row.theme) : null;
  } catch (err) {
    if (isMissingTable(err)) throw new ThemeStoreUnavailableError();
    throw err;
  }
}

/** Saves the user's theme (validated by the caller with parseThemePreference). */
export async function saveThemePreference(userId: string, theme: ThemePreference): Promise<void> {
  const value = theme as unknown as Prisma.InputJsonObject;
  try {
    await prisma.userPreference.upsert({
      where: { userId },
      create: { userId, theme: value },
      update: { theme: value },
    });
  } catch (err) {
    if (isMissingTable(err)) throw new ThemeStoreUnavailableError();
    throw err;
  }
}
