import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import {
  getOrCreateTeamLineup,
  saveLineupDraft,
  lockEleven,
  LineupError,
} from '@/modules/lineup/lineup.service';
import { getRoomPhase } from '@/modules/rooms/room-phase.service';
import { Formation } from '@prisma/client';
import { requireRoomMember, requireTeamInRoom } from '@/lib/route-auth';
import { getSocketServer } from '@/server/socket';
import { driveRoomPhase } from '@/server/socket/phase-driver';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string; teamId: string } }
) {
  // Members only, same-room team only: reading creates a draft lineup if none exists.
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  const crossRoom = await requireTeamInRoom(params.teamId, access.room.id);
  if (crossRoom) return crossRoom;

  try {
    const lineup = await getOrCreateTeamLineup(params.teamId, access.user.id);
    return NextResponse.json({ success: true, lineup });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch lineup' },
      { status: 400 }
    );
  }
}

// PUT: Save Lineup Draft
export async function PUT(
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
    const { formation, assignments, expectedVersion } = body;

    if (!formation || !Array.isArray(assignments)) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields: formation, assignments' },
        { status: 400 }
      );
    }

    const updated = await saveLineupDraft({
      userId: user.id,
      teamId: params.teamId,
      formation: formation as Formation,
      assignments,
      expectedVersion,
    });

    return NextResponse.json({ success: true, lineup: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to save lineup draft' },
      { status: error instanceof LineupError ? 400 : 500 }
    );
  }
}

// POST: Submit Final Starting Eleven
/**
 * POST: Lock Eleven (team captain, during squad submission only). The locked eleven is final;
 * the last team to lock starts the tournament.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { code: string; teamId: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  const crossRoom = await requireTeamInRoom(params.teamId, access.room.id);
  if (crossRoom) return crossRoom;

  try {
    const body = await req.json();
    const { formation, assignments } = body;

    if (!formation || !Array.isArray(assignments)) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields: formation, assignments' },
        { status: 400 }
      );
    }

    const { phase } = await getRoomPhase(access.room.id);
    if (phase !== 'SQUAD_SUBMISSION') {
      const error =
        phase === 'SIMULATION' || phase === 'DONE'
          ? 'Squad submission is over; elevens can no longer be locked.'
          : 'You can lock your eleven once trading has closed.';
      return NextResponse.json({ success: false, error }, { status: 400 });
    }

    const locked = await lockEleven({
      userId: access.user.id,
      teamId: params.teamId,
      formation: formation as Formation,
      assignments,
    });

    // The last team to lock starts the tournament (squad submission -> simulation).
    await driveRoomPhase(getSocketServer(), locked.roomId);

    return NextResponse.json({ success: true, lineup: locked });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to lock the eleven' },
      { status: error instanceof LineupError ? 400 : 500 }
    );
  }
}
