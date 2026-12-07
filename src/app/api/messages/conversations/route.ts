import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import {
  getUserConversations,
  getOrCreateConversation,
} from '@/modules/messaging/direct-message.service';

export async function GET(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const conversations = await getUserConversations(user.id);
    return NextResponse.json({ success: true, conversations });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to retrieve conversations' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;

  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const targetUserId = body.targetUserId;

    if (!targetUserId) {
      return NextResponse.json(
        { success: false, error: 'targetUserId is required' },
        { status: 400 }
      );
    }

    const conversation = await getOrCreateConversation(user.id, targetUserId);
    return NextResponse.json({ success: true, conversation });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to start conversation' },
      { status: 400 }
    );
  }
}
