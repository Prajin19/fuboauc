import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { POOL_IS_AUTOMATIC } from '@/modules/auction/player-randomization.service';

/**
 * Refused for everyone: the server draws and locks the pool when the auction starts, and
 * clients only ever get the lot on the block, so the pool and its order are never sent.
 */
async function refuse(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  const user = token ? await getCurrentUser(token) : null;
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ success: false, error: POOL_IS_AUTOMATIC }, { status: 403 });
}

export async function GET(req: NextRequest) {
  return refuse(req);
}

export async function POST(req: NextRequest) {
  return refuse(req);
}

export async function PATCH(req: NextRequest) {
  return refuse(req);
}
