import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { ELEVENS_ARE_LOCKED_BY_TEAMS } from '@/modules/lineup/lineup.service';

/**
 * Refused for everyone: each team locks its own eleven, and when squad submission ends the
 * server locks the best eleven of every team that has not.
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value || req.cookies.get('auth-token')?.value;
  const user = token ? await getCurrentUser(token) : null;
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ error: ELEVENS_ARE_LOCKED_BY_TEAMS }, { status: 403 });
}
