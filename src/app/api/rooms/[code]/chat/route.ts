import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getRoomMessages, sendRoomMessage } from '@/modules/chat/room-chat.service';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');
  const cursor = searchParams.get('cursor') || undefined;
  const limit = limitParam ? parseInt(limitParam, 10) : 50;

  try {
    const data = await getRoomMessages(user.id, params.code, { limit, cursor });
    return NextResponse.json({ success: true, ...data });
  } catch (err: any) {
    const status = err.name === 'ChatAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve messages' },
      { status }
    );
  }
}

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
    const body = await req.json();
    const content = body.content;
    const message = await sendRoomMessage(user.id, params.code, content);

    return NextResponse.json({ success: true, message });
  } catch (err: any) {
    const status = err.name === 'ChatAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to send message' },
      { status }
    );
  }
}
