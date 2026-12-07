import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { prisma } from '@/lib/prisma';
import { pauseAuction, getAuctionSnapshot } from '@/modules/auction/auction-state.service';
import { getSocketServer } from '@/server/socket';
import { stopLotTimer } from '@/server/socket/auction-timer';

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
      return NextResponse.json({ success: false, error: 'Only administrator can pause the auction.' }, { status: 403 });
    }

    const updated = await pauseAuction(room.id, user.id);
    stopLotTimer(room.id);

    const io = getSocketServer();
    if (io) {
      io.to(`auction:${room.id}`).emit('auction:paused', {
        roomId: room.id,
        pausedAt: new Date().toISOString(),
      });
      const snapshot = await getAuctionSnapshot(room.id);
      if (snapshot) {
        io.to(`auction:${room.id}`).emit('auction:state', snapshot);
      }
    }

    return NextResponse.json({ success: true, auction: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to pause auction' },
      { status: 400 }
    );
  }
}
