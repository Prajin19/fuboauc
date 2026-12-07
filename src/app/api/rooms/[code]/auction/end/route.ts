import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { AUCTION_ENDS_ON_ITS_OWN } from '@/modules/auction/auction-state.service';

/**
 * Refused for everyone: the auction ends on its own (players run out, every squad full) or by
 * the teams' unanimous Stop vote; trading then opens automatically.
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
  return NextResponse.json({ success: false, error: AUCTION_ENDS_ON_ITS_OWN }, { status: 403 });
}
