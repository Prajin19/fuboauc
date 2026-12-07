import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { transferCaptaincy } from '@/modules/teams/service';
import { transferCaptaincySchema } from '@/modules/teams/schema';

export async function PATCH(
  req: NextRequest,
  { params }: { params: { code: string; teamId: string } }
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
    const body = await req.json();
    const { targetUserId } = transferCaptaincySchema.parse(body);

    await transferCaptaincy(user.id, params.teamId, targetUserId);
    return NextResponse.json({ success: true, message: 'Captaincy transferred successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to transfer captaincy' },
      { status: 400 }
    );
  }
}
