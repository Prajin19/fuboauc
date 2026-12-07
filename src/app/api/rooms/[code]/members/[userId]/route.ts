import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getRoomByCode, removeRoomMember } from '@/modules/rooms/service';
import { getSocketServer } from '@/server/socket';
import { refreshLobby } from '@/server/socket/auction-votes';

export async function DELETE(
  req: NextRequest,
  { params }: { params: { code: string; userId: string } }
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
    await removeRoomMember(user.id, room.id, params.userId);
    // Their franchise may be gone: every page gets the new Ready count (the others may all be ready).
    const io = getSocketServer();
    if (io) await refreshLobby(io, room.id);
    return NextResponse.json({ success: true, message: 'Member removed successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to remove member' },
      { status: 400 }
    );
  }
}
