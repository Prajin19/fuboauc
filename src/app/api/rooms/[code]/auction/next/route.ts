import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { prisma } from '@/lib/prisma';
import { advanceAuction, getAuctionSnapshot } from '@/modules/auction/auction-state.service';
import { getSocketServer } from '@/server/socket';
import { startLotTimer } from '@/server/socket/auction-timer';
import { clearAuctionVotes, evaluateAuctionVotes } from '@/server/socket/auction-votes';
import { driveRoomPhase } from '@/server/socket/phase-driver';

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
      select: { id: true, adminId: true },
    });

    if (!room) {
      return NextResponse.json({ success: false, error: 'Room not found' }, { status: 404 });
    }

    if (room.adminId !== user.id) {
      return NextResponse.json({ success: false, error: 'Only administrator can advance auction lots.' }, { status: 403 });
    }

    // Admin Skip / Next Lot: the running player is closed as UNSOLD and the next lot starts.
    const adv = await advanceAuction(room.id, { skipCurrentLot: true });

    const io = getSocketServer();
    if (io) {
      if (adv.type !== 'AUCTION_COMPLETED') {
        startLotTimer(io, room.id);
        void evaluateAuctionVotes(io, room.id);
      }
      const snapshot = await getAuctionSnapshot(room.id);
      if (snapshot) {
        io.to(`auction:${room.id}`).emit('auction:state', snapshot);
      }
    }
    if (adv.type === 'AUCTION_COMPLETED') {
      // Trading starts automatically.
      clearAuctionVotes(room.id);
      await driveRoomPhase(io, room.id);
    }

    return NextResponse.json({ success: true, result: adv });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to advance auction' },
      { status: 400 }
    );
  }
}
