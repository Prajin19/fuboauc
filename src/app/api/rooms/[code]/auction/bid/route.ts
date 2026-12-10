import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { prisma } from '@/lib/prisma';
import { placeBid, ConcurrencyError, BiddingValidationError } from '@/modules/auction/bidding.service';
import { getAuctionSnapshot } from '@/modules/auction/auction-state.service';
import { getSocketServer } from '@/server/socket';
import { onBidPlaced } from '@/server/socket/auction-votes';

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  if (!token) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const user = await getCurrentUser(token);
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const room = await prisma.room.findUnique({
      where: { code: params.code.toUpperCase() },
      select: { id: true },
    });

    if (!room) {
      return NextResponse.json({ success: false, error: 'Room not found' }, { status: 404 });
    }

    const body = await req.json();
    const { lotId, teamId, amount } = body;

    if (!lotId || !teamId || amount === undefined) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields: lotId, teamId, amount' },
        { status: 400 }
      );
    }

    const result = await placeBid({
      roomId: room.id,
      lotId,
      teamId,
      userId: user.id,
      amount: Number(amount),
    });

    // Broadcast via socket
    const io = getSocketServer();
    if (io) {
      io.to(`auction:${room.id}`).emit('auction:bid-updated', {
        roomId: room.id,
        lotId,
        bid: result.bid,
        currentPrice: result.currentPrice,
        winningTeamId: result.currentWinningTeamId,
        winningTeamName: result.currentWinningTeamName,
        timerEndsAt: result.timerEndsAt,
        extended: result.extended,
      });

      // The bidder's reply does not wait for the rest. The room gets the full state; then the
      // bidder's and the outbid team's skip votes are withdrawn; if every other team skipped
      // him, he is sold now.
      void (async () => {
        const snapshot = await getAuctionSnapshot(room.id);
        if (snapshot) {
          io.to(`auction:${room.id}`).emit('auction:state', snapshot);
        }
        await onBidPlaced(io, room.id, lotId, teamId, Number(amount));
      })().catch((err) => console.error(`[Bid] Room update after a bid in room ${room.id} failed:`, err));
    }

    return NextResponse.json(result);
  } catch (error: any) {
    if (error instanceof ConcurrencyError || error instanceof BiddingValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to place bid' },
      { status: 500 }
    );
  }
}
