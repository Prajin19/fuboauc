import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { markConversationAsRead } from '@/modules/messaging/direct-message.service';

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const result = await markConversationAsRead(user.id, params.id);
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    const status = err.name === 'MessagingAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to mark conversation read' },
      { status }
    );
  }
}
