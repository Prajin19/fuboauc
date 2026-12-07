import { NextRequest, NextResponse } from 'next/server';
import { getTournamentSnapshot } from '@/modules/tournament/tournament-lifecycle.service';
import { requireRoomMember } from '@/lib/route-auth';
import { getSocketServer } from '@/server/socket';
import { resumeTournament } from '@/server/socket/phase-driver';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  try {
    // A tournament whose match loop is not running (after a restart, say) plays on from here.
    await resumeTournament(getSocketServer(), access.room.id);
    const snapshot = await getTournamentSnapshot(access.room.id);
    return NextResponse.json(snapshot);
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Failed to fetch tournament snapshot' },
      { status: error.name === 'TournamentError' ? 400 : 500 }
    );
  }
}
