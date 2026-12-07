import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRoomMember } from '@/lib/route-auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  try {
    const events = await prisma.auctionEvent.findMany({
      where: { roomId: access.room.id },
      orderBy: { timestamp: 'desc' },
      take: 100,
    });

    return NextResponse.json({ success: true, events });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch events' },
      { status: 500 }
    );
  }
}
