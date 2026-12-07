import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { TOURNAMENT_IS_AUTOMATIC } from '@/modules/tournament/tournament-lifecycle.service';

/**
 * Refused for everyone: the server plays the tournament one match at a time and reveals each
 * result as it is played, the winner last. No match, round or tournament is played by hand.
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value || req.cookies.get('auth-token')?.value;
  const user = token ? await getCurrentUser(token) : null;
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ error: TOURNAMENT_IS_AUTOMATIC }, { status: 403 });
}
