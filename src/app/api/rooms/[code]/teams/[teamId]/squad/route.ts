import { NextRequest, NextResponse } from 'next/server';
import { getTeamSquad } from '@/modules/squad/squad.service';
import { validateSquadComposition } from '@/modules/squad/squad-validation.service';
import { requireRoomMember, requireTeamInRoom } from '@/lib/route-auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string; teamId: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  const crossRoom = await requireTeamInRoom(params.teamId, access.room.id);
  if (crossRoom) return crossRoom;

  try {
    const squadDetails = await getTeamSquad(params.teamId, access.user.id);
    const validation = await validateSquadComposition(params.teamId);

    return NextResponse.json({
      success: true,
      squad: squadDetails,
      validation,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to retrieve squad' },
      { status: 400 }
    );
  }
}
