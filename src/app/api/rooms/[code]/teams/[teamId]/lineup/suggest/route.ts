import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { generateLineupSuggestion } from '@/modules/lineup/lineup-suggestion.service';
import { Formation } from '@prisma/client';
import { requireRoomMember, requireTeamInRoom } from '@/lib/route-auth';

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string; teamId: string } }
) {
  // Members of this room, for a team in this room...
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;
  const crossRoom = await requireTeamInRoom(params.teamId, access.room.id);
  if (crossRoom) return crossRoom;

  // ...that they belong to: another team's best eleven would hint at hidden ratings.
  const team = await prisma.team.findUnique({
    where: { id: params.teamId },
    select: { captainId: true, members: { where: { userId: access.user.id }, select: { userId: true } } },
  });
  if (!team || (team.captainId !== access.user.id && team.members.length === 0)) {
    return NextResponse.json(
      { success: false, error: 'Only members of this team can get its lineup suggestion.' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const requested = body?.formation as Formation | undefined;
    const formation = requested && Object.values(Formation).includes(requested) ? requested : Formation.F_433;

    const suggestion = await generateLineupSuggestion(params.teamId, formation);
    return NextResponse.json({ success: true, suggestion });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to generate lineup suggestion' },
      { status: 400 }
    );
  }
}
