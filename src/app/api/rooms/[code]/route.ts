import { NextRequest, NextResponse } from 'next/server';
import { RoomStatus } from '@prisma/client';
import { getCurrentUser } from '@/modules/auth/service';
import { deleteRoom, getRoomByCode, updateRoomSettings, updateRoomStatus } from '@/modules/rooms/service';
import { updateRoomSettingsSchema, updateRoomStatusSchema } from '@/modules/rooms/schema';
import { getSocketServer } from '@/server/socket';
import { requireRoomAccess, buildRoomPreview } from '@/lib/route-auth';
import { stopLotTimer } from '@/server/socket/auction-timer';
import { driveRoomPhase, stopRoomPhaseTimer } from '@/server/socket/phase-driver';
import { clearAuctionVotes, evaluateAuctionVotes } from '@/server/socket/auction-votes';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  // Login required. Members get full room details; authenticated non-members holding
  // the invitation code get only a minimal preview so they can join.
  const access = await requireRoomAccess(req, params.code);
  if (!access.ok) return access.response;

  try {
    if (!access.isMember) {
      const preview = await buildRoomPreview(access.room);
      return NextResponse.json({ success: true, room: preview });
    }

    const room = await getRoomByCode(access.room.code, access.user.id);
    return NextResponse.json({ success: true, room });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Room not found' },
      { status: 404 }
    );
  }
}

export async function PATCH(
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
    const room = await getRoomByCode(params.code, user.id);
    const body = await req.json();

    if (body.status !== undefined) {
      const { status } = updateRoomStatusSchema.parse(body);
      const newStatus = await updateRoomStatus(user.id, room.id, status);

      const io = getSocketServer();
      if (io) {
        io.to(`room:${room.id}`).to(`auction:${room.id}`).emit('room:status-updated', {
          roomId: room.id,
          roomCode: params.code.toUpperCase(),
          status: newStatus,
        });
      }
      // Going back (reopening registration, or cancelling the start countdown) clears the Ready
      // votes; moving towards the auction keeps them. Marking the auction ready starts its
      // countdown (sent to every page and timed by the phase driver), going back cancels it.
      if (newStatus === RoomStatus.WAITING || room.status === RoomStatus.AUCTION_READY) clearAuctionVotes(room.id);
      if (io) {
        await driveRoomPhase(io, room.id);
        void evaluateAuctionVotes(io, room.id); // every page's Ready count
      }

      return NextResponse.json({ success: true, status: newStatus });
    }

    const validatedSettings = updateRoomSettingsSchema.parse(body);
    await updateRoomSettings(user.id, room.id, validatedSettings);
    return NextResponse.json({ success: true, message: 'Settings updated successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update room' },
      { status: 400 }
    );
  }
}

/**
 * Admin: close the room for good. The room and everything in it are deleted; everyone
 * still on one of its pages gets `room:closed` and is taken out of its channels.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const closed = await deleteRoom(user.id, params.code);

    // Nothing keeps running for the deleted room.
    stopLotTimer(closed.id);
    stopRoomPhaseTimer(closed.id);
    clearAuctionVotes(closed.id);

    const io = getSocketServer();
    if (io) {
      const channels = [
        `room:${closed.id}`,
        `auction:${closed.id}`,
        `room_trading:${closed.id}`,
        `room:${closed.id}:tournament`,
        `room_chat:${closed.id}`,
      ];
      io.to(channels).emit('room:closed', { roomId: closed.id, roomCode: closed.code });
      io.in(channels).socketsLeave(channels);
    }

    return NextResponse.json({ success: true, roomId: closed.id });
  } catch (error: any) {
    const message: string = error.message || 'Failed to close the room';
    const status = message === 'Room not found' ? 404 : message.startsWith('Unauthorized') ? 403 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
