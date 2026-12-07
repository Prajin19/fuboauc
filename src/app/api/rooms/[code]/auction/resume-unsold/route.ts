import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { prisma } from '@/lib/prisma';
import { advanceAuction, getAuctionSnapshot } from '@/modules/auction/auction-state.service';
import { getSocketServer } from '@/server/socket';
import { startLotTimer } from '@/server/socket/auction-timer';
import { clearAuctionVotes } from '@/server/socket/auction-votes';
import { driveRoomPhase } from '@/server/socket/phase-driver';
import { RoomStatus } from '@prisma/client';

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  if (!token) {
    return NextResponse.json({ success: false, error: 'Unauthorized: Authentication required.' }, { status: 401 });
  }

  const user = await getCurrentUser(token);
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized: User session invalid.' }, { status: 401 });
  }

  try {
    const room = await prisma.room.findUnique({
      where: { code: params.code.toUpperCase() },
      include: { auction: true, settings: true },
    });

    if (!room) {
      return NextResponse.json({ success: false, error: 'Room not found.' }, { status: 404 });
    }

    if (room.adminId !== user.id) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only the room administrator can resume the auction.' },
        { status: 403 }
      );
    }

    // Optional body { clearance: true }: every unsold player is re-offered at the minimum price.
    const body = await req.json().catch(() => ({}));
    const clearanceRound = Boolean(body && typeof body === 'object' && (body as any).clearance === true);

    // Advance auction to generate next unsold round and activate first lot
    const adv = await advanceAuction(room.id, { clearanceRound, adminResume: true });
    clearAuctionVotes(room.id);

    const io = getSocketServer();
    if (io) {
      if (adv.type !== 'AUCTION_COMPLETED') {
        startLotTimer(io, room.id);
      }

      // Broadcast room status change to both auction and room lobby channels
      io.to(`auction:${room.id}`).to(`room:${room.id}`).emit('room:status-updated', {
        roomId: room.id,
        status: RoomStatus.AUCTION_ACTIVE,
      });

      const snapshot = await getAuctionSnapshot(room.id, user.id);
      if (snapshot) {
        io.to(`auction:${room.id}`).to(`room:${room.id}`).emit('auction:state', snapshot);
      }
    }

    // Clients learn the room is back in the auction (or, if nothing was left, in trading).
    await driveRoomPhase(io, room.id);

    const updatedSnapshot = await getAuctionSnapshot(room.id, user.id);
    return NextResponse.json({ success: true, snapshot: updatedSnapshot, result: adv });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to resume unsold auction round.' },
      { status: 400 }
    );
  }
}
