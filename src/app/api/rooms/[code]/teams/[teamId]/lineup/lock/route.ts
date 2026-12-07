import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { ELEVENS_ARE_LOCKED_BY_TEAMS } from '@/modules/lineup/lineup.service';

/**
 * Refused for everyone: a team's eleven is locked by its captain (Lock Eleven, the lineup
 * route's POST) or, when squad submission ends, by the server.
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  if (!token) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  const user = await getCurrentUser(token);
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ success: false, error: ELEVENS_ARE_LOCKED_BY_TEAMS }, { status: 403 });
}
