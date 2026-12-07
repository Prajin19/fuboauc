import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getRoomByCode, regenerateInvitationCode } from '@/modules/rooms/service';

export async function POST(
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
    const newCode = await regenerateInvitationCode(user.id, room.id);
    return NextResponse.json({ success: true, code: newCode });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to regenerate code' },
      { status: 400 }
    );
  }
}
