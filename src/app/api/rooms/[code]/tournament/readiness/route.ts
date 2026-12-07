import { NextRequest, NextResponse } from 'next/server';
import { checkTournamentReadiness } from '@/modules/tournament/readiness.service';
import { requireRoomMember } from '@/lib/route-auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  try {
    const result = await checkTournamentReadiness(access.room.id);
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Failed to check tournament readiness' },
      { status: error.name === 'TournamentError' ? 400 : 500 }
    );
  }
}
