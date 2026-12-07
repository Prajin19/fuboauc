import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import {
  createTradeProposal,
  getRoomTradeOffers,
} from '@/modules/trading/trade-offer.service';
import { getSocketServer } from '@/server/socket';
import { announceOffer } from '@/server/socket/trade-broadcast';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const filter = (searchParams.get('filter') as 'active' | 'completed' | 'all') || 'all';

  try {
    const offers = await getRoomTradeOffers(user.id, params.code, filter);
    return NextResponse.json({ success: true, offers });
  } catch (err: any) {
    const status = err.name === 'TradeAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve trade offers' },
      { status }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { senderTeamId, receiverTeamId, offeredPlayerIds, requestedPlayerIds, message } = body;

    const offer = await createTradeProposal(user.id, params.code, senderTeamId, {
      receiverTeamId,
      offeredPlayerIds,
      requestedPlayerIds,
      message,
    });

    announceOffer(getSocketServer(), 'trade:new-offer', offer);
    return NextResponse.json({ success: true, offer });
  } catch (err: any) {
    const status = err.name === 'TradeAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to submit trade proposal' },
      { status }
    );
  }
}
