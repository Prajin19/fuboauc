import { NextRequest, NextResponse } from 'next/server';
import { requireRoomMember } from '@/lib/route-auth';
import { getRoomPhase } from '@/modules/rooms/room-phase.service';

/** The room's current phase and when it ends (members only). Clients render it as is. */
export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  try {
    const phase = await getRoomPhase(access.room.id);
    return NextResponse.json({ success: true, phase });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to read the room phase' },
      { status: 400 }
    );
  }
}
