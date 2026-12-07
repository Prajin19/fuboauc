import { NextRequest, NextResponse } from 'next/server';
import { logoutUser } from '@/modules/auth/service';
import { getSocketServer } from '@/server/socket';
import { disconnectSocketsForSession } from '@/server/socket/socket-auth';

export async function POST(req: NextRequest) {
  const token = req.cookies.get('arena_token')?.value;
  if (token) {
    await logoutUser(token);

    // Revoke live socket access immediately for this session.
    const io = getSocketServer();
    if (io) {
      disconnectSocketsForSession(io, token);
    }
  }

  const response = NextResponse.json({ success: true, message: 'Logged out' });
  response.cookies.set('arena_token', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });

  return response;
}
