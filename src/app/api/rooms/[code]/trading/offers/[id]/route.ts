import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getTradeOfferById } from '@/modules/trading/trade-offer.service';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string; id: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const offer = await getTradeOfferById(user.id, params.id);
    return NextResponse.json({ success: true, offer });
  } catch (err: any) {
    const status = err.name === 'TradeAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve trade offer' },
      { status }
    );
  }
}
