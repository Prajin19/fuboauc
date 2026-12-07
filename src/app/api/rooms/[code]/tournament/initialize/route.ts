import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { TOURNAMENT_IS_AUTOMATIC } from '@/modules/tournament/tournament-lifecycle.service';

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  try {
    const token = req.cookies.get('arena_token')?.value || req.cookies.get('auth-token')?.value;
    const user = token ? await getCurrentUser(token) : null;
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Refused: the tournament starts on the server's schedule, when squad submission ends.
    return NextResponse.json({ error: TOURNAMENT_IS_AUTOMATIC }, { status: 403 });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Failed to initialize tournament' },
      { status: error.name === 'TournamentError' ? 400 : 500 }
    );
  }
}
