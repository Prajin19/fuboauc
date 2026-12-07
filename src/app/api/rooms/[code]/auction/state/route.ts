import { NextRequest, NextResponse } from 'next/server';
import { getAuctionSnapshot } from '@/modules/auction/auction-state.service';
import { getSocketServer } from '@/server/socket';
import { recoverAndSyncAuction, isTimerActive } from '@/server/socket/auction-timer';
import { requireRoomMember } from '@/lib/route-auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  // Authentication and room membership are required BEFORE any recovery runs, so
  // logged-out users and non-members can neither read the snapshot nor trigger
  // lot finalization / advancement.
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;
  const { user, room } = access;

  try {
    // Members' polling keeps driving recovery (C2 sale routine + M2 cooldown/limits apply).
    const io = getSocketServer();
    if (!isTimerActive(room.id)) {
      await recoverAndSyncAuction(io, room.id);
    }

    const snapshot = await getAuctionSnapshot(room.id, user.id);
    if (!snapshot) {
      return NextResponse.json({ success: false, error: 'Auction snapshot unavailable' }, { status: 404 });
    }

    snapshot.isCurrentUserAdmin = access.isAdmin;

    return NextResponse.json({
      success: true,
      snapshot,
      currentUserId: user.id,
      isCurrentUserAdmin: access.isAdmin,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 });
  }
}
