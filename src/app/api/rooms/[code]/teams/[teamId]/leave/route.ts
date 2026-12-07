import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { leaveTeam } from '@/modules/teams/service';
import { prisma } from '@/lib/prisma';
import { getSocketServer } from '@/server/socket';
import { refreshLobby } from '@/server/socket/auction-votes';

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
    const team = await prisma.team.findUnique({ where: { id: params.teamId }, select: { roomId: true } });
    await leaveTeam(user.id, params.teamId);
    // The franchise may be gone: every page gets the new Ready count (the others may all be ready).
    const io = getSocketServer();
    if (io && team) await refreshLobby(io, team.roomId);
    return NextResponse.json({ success: true, message: 'Left team successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to leave team' },
      { status: 400 }
    );
  }
}
