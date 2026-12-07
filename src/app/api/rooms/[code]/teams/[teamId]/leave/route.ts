import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { leaveTeam } from '@/modules/teams/service';

export async function POST(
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
    await leaveTeam(user.id, params.teamId);
    return NextResponse.json({ success: true, message: 'Left team successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to leave team' },
      { status: 400 }
    );
  }
}
