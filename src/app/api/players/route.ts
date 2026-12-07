import { NextRequest, NextResponse } from 'next/server';
import { getPlayers } from '@/modules/players/service';
import { PlayerCategory, PlayerPosition, CareerStatus } from '@prisma/client';
import { PositionGroup } from '@/modules/players/types';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);

  const search = searchParams.get('search') || undefined;
  const position = (searchParams.get('position') as PlayerPosition) || undefined;
  const positionGroup = (searchParams.get('positionGroup') as PositionGroup) || undefined;
  const category = (searchParams.get('category') as PlayerCategory) || undefined;
  const nationality = searchParams.get('nationality') || undefined;
  // minRating / maxRating are intentionally not supported: ratings are hidden.
  // The page size is capped in getPlayers (MAX_PLAYER_PAGE_SIZE).
  const careerStatus = (searchParams.get('careerStatus') as CareerStatus) || undefined;
  const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : 50;
  const offset = searchParams.get('offset') ? Number(searchParams.get('offset')) : 0;

  try {
    const result = await getPlayers({
      search,
      position,
      positionGroup,
      category,
      nationality,
      careerStatus,
      limit,
      offset,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch players' },
      { status: 500 }
    );
  }
}
