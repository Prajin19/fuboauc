import { NextRequest, NextResponse } from 'next/server';
import { getRoomTradeHistory } from '@/modules/trading/trade-history.service';
import { requireRoomMember } from '@/lib/route-auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  try {
    const transactions = await getRoomTradeHistory(access.room.id);
    return NextResponse.json({ success: true, transactions });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve trade history' },
      { status: 400 }
    );
  }
}
