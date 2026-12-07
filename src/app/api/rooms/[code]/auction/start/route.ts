import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { AUCTION_STARTS_ON_ITS_OWN } from '@/modules/auction/auction-state.service';

/**
 * Refused for everyone: once the admin marks the auction ready, it starts when every connected
 * team is ready or when its countdown ends (startAuctionNow in the phase driver).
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
  return NextResponse.json({ success: false, error: AUCTION_STARTS_ON_ITS_OWN }, { status: 403 });
}
