import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { acceptTradeOffer } from '@/modules/trading/trade-execution.service';
import { TradeExecutionAbortedError } from '@/modules/trading/trade-validation.service';
import { getSocketServer } from '@/server/socket';
import { announceAcceptResult, announceTradeExpired } from '@/server/socket/trade-broadcast';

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
    const versionNumber = parseInt(body.versionNumber, 10);

    const result = await acceptTradeOffer(user.id, params.id, versionNumber);
    // Tell the other team's screen too (same events as the socket accept path).
    announceAcceptResult(getSocketServer(), result);
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    // The trade could not go through and the offer was expired: tell both teams' screens.
    if (err instanceof TradeExecutionAbortedError && err.expiredOffer) {
      announceTradeExpired(getSocketServer(), err.expiredOffer as { roomId: string }, err.message);
      return NextResponse.json(
        { success: false, error: err.message, expired: true, offer: err.expiredOffer },
        { status: 409 }
      );
    }
    const status = err.name === 'TradeAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to accept trade offer' },
      { status }
    );
  }
}
