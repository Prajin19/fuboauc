import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { getRoomByCode } from '@/modules/rooms/service';
import { createTeam } from '@/modules/teams/service';
import { createTeamSchema } from '@/modules/teams/schema';
import { getSocketServer } from '@/server/socket';
import { refreshLobby } from '@/server/socket/auction-votes';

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
    // The last free franchise slot filled: the start countdown begins. Every page gets the new
    // Ready count.
    const io = getSocketServer();
    if (io) await refreshLobby(io, room.id);
    return NextResponse.json({ success: true, team }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to create team' },
      { status: 400 }
    );
  }
}
