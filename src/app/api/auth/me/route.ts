import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';

export async function GET(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  if (!token) {
    return NextResponse.json({ success: false, user: null }, { status: 401 });
  }

  const user = await getCurrentUser(token);
  if (!user) {
    return NextResponse.json({ success: false, user: null }, { status: 401 });
  }

  return NextResponse.json({ success: true, user });
}
