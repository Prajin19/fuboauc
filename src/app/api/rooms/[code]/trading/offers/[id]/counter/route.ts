import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { createCounterOffer } from '@/modules/trading/trade-negotiation.service';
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
    const body = await req.json();
    const { offeredPlayerIds, requestedPlayerIds, message } = body;

    const offer = await createCounterOffer(user.id, params.id, {
      offeredPlayerIds,
      requestedPlayerIds,
      message,
    });

    announceOffer(getSocketServer(), 'trade:counteroffer', offer);
    return NextResponse.json({ success: true, offer });
  } catch (err: any) {
    const status = err.name === 'TradeAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to submit counteroffer' },
      { status }
    );
  }
}
