import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { rejectTradeOffer } from '@/modules/trading/trade-offer.service';
import { getSocketServer } from '@/server/socket';
import { announceOffer } from '@/server/socket/trade-broadcast';

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string; id: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const offer = await rejectTradeOffer(user.id, params.id);
    announceOffer(getSocketServer(), 'trade:rejected', offer);
    return NextResponse.json({ success: true, offer });
  } catch (err: any) {
    const status = err.name === 'TradeAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to reject trade offer' },
      { status }
    );
  }
}
