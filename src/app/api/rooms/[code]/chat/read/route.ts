import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { markRoomChatAsRead, getRoomUnreadCount } from '@/modules/chat/room-chat.service';

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    await markRoomChatAsRead(user.id, params.code);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to mark as read' },
      { status: 400 }
    );
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const unreadCount = await getRoomUnreadCount(user.id, params.code);
    return NextResponse.json({ success: true, unreadCount });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to get unread count' },
      { status: 400 }
    );
  }
}
