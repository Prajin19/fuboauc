import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getRoomByCode } from '@/modules/rooms/service';
import { createTeam } from '@/modules/teams/service';
import { createTeamSchema } from '@/modules/teams/schema';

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
    const body = await req.json();
    const validated = createTeamSchema.parse(body);

    const team = await createTeam(user.id, room.id, validated);
    return NextResponse.json({ success: true, team }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to create team' },
      { status: 400 }
    );
  }
}
