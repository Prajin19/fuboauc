import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { ThemeStoreUnavailableError, getThemePreference, saveThemePreference } from '@/modules/users/theme';
import { parseThemePreference } from '@/lib/theme/preference';

/** The signed-in user's theme. Each account has its own; rooms never share or override it. */
async function currentUser(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  return token ? getCurrentUser(token) : null;
}

function unavailable(userId: string) {
  // The browser keeps the theme locally (per user) until the database has the preferences table.
  return NextResponse.json(
    { success: false, userId, error: 'Theme sync is not available yet', code: 'THEME_STORE_UNAVAILABLE' },
    { status: 503 }
  );
}

export async function GET(req: NextRequest) {
  const user = await currentUser(req);
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  try {
    const theme = await getThemePreference(user.id);
    return NextResponse.json({ success: true, userId: user.id, theme });
  } catch (err) {
    if (err instanceof ThemeStoreUnavailableError) return unavailable(user.id);
    return NextResponse.json({ success: false, error: 'Failed to load theme' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const user = await currentUser(req);
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const theme = parseThemePreference((body as { theme?: unknown } | null)?.theme);
  if (!theme) return NextResponse.json({ success: false, error: 'Invalid theme' }, { status: 400 });

  try {
    await saveThemePreference(user.id, theme);
    return NextResponse.json({ success: true, theme });
  } catch (err) {
    if (err instanceof ThemeStoreUnavailableError) return unavailable(user.id);
    return NextResponse.json({ success: false, error: 'Failed to save theme' }, { status: 500 });
  }
}
