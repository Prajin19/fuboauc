import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import {
  getConversationMessages,
  sendDirectMessage,
} from '@/modules/messaging/direct-message.service';

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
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
    const data = await getConversationMessages(user.id, params.id, { limit, cursor });
    return NextResponse.json({ success: true, ...data });
  } catch (err: any) {
    const status = err.name === 'MessagingAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve messages' },
      { status }
    );
  }
}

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
    const body = await req.json();
    const content = body.content;
    const result = await sendDirectMessage(user.id, params.id, content);

    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    const status = err.name === 'MessagingAuthorizationError' ? 403 : 400;
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to send message' },
      { status }
    );
  }
}
