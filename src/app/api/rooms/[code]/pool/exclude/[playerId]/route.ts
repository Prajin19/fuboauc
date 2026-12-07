import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { POOL_IS_AUTOMATIC } from '@/modules/auction/player-randomization.service';

/** Refused for everyone: nobody changes the pool by hand (see the pool route). */
export async function DELETE(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  if (!token) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const user = await getCurrentUser(token);
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ success: false, error: POOL_IS_AUTOMATIC }, { status: 403 });
}
