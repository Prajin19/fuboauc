import { NextRequest, NextResponse } from 'next/server';
import { getPlayerById } from '@/modules/players/service';

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const player = await getPlayerById(params.id);
    return NextResponse.json({ success: true, player });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Player not found' },
      { status: 404 }
    );
  }
}
