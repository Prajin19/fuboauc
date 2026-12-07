import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { createRoom, getPublicRooms } from '@/modules/rooms/service';
import { createRoomSchema } from '@/modules/rooms/schema';
import { RoomStatus } from '@prisma/client';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const search = searchParams.get('search') || undefined;
  const statusParam = searchParams.get('status') as RoomStatus | null;
  const onlyAvailable = searchParams.get('onlyAvailable') === 'true';

  try {
    const rooms = await getPublicRooms({
      search,
      status: statusParam || undefined,
      onlyAvailable,
    });
    return NextResponse.json({ success: true, rooms });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch rooms' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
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
    const validated = createRoomSchema.parse(body);
    const room = await createRoom(user.id, validated);

    return NextResponse.json({ success: true, room }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to create room' },
      { status: 400 }
    );
  }
}
