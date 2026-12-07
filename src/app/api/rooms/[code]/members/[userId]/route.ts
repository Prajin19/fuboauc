import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getRoomByCode, removeRoomMember } from '@/modules/rooms/service';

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
    return NextResponse.json({ success: true, message: 'Member removed successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to remove member' },
      { status: 400 }
    );
  }
}
