import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { RoomResultsUnavailableError, getUserRoomResults } from '@/modules/users/room-results';

/** The signed-in user's results in finished rooms, newest first (kept after a room is closed). */
export async function GET(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  try {
    const results = await getUserRoomResults(user.id);
    return NextResponse.json({
      success: true,
      results: results.map(({ userId: _userId, createdAt: _createdAt, ...r }) => r),
    });
  } catch (err) {
    if (err instanceof RoomResultsUnavailableError) {
      return NextResponse.json(
        { success: false, error: 'Room results are not available yet', code: 'RESULTS_UNAVAILABLE' },
        { status: 503 }
      );
    }
    console.error('[results] GET failed:', err);
    return NextResponse.json({ success: false, error: 'Failed to load results' }, { status: 500 });
  }
}
