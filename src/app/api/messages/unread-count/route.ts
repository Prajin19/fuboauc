import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getTotalUnreadCount } from '@/modules/messaging/direct-message.service';

export async function GET(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, unreadCount: 0 });
  }

  try {
    const count = await getTotalUnreadCount(user.id);
    return NextResponse.json({ success: true, unreadCount: count });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to get unread count' },
      { status: 500 }
    );
  }
}
