import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getTradingWindowSnapshot, TRADING_IS_AUTOMATIC } from '@/modules/trading/trading-window.service';
import { requireRoomMember } from '@/lib/route-auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  // Members only: the snapshot may create the window row or close an overdue window.
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  try {
    const snapshot = await getTradingWindowSnapshot(access.room.id);
    return NextResponse.json({ success: true, window: snapshot });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve trading window status' },
      { status: 400 }
    );
  }
}

/**
 * Refused for everyone: trading opens when the auction ends and closes when its timer runs
 * out. Nobody can open, reopen, pause, resume or close it by hand.
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;
  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }
  return NextResponse.json({ success: false, error: TRADING_IS_AUTOMATIC }, { status: 403 });
}
