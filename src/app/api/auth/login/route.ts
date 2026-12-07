import { NextRequest, NextResponse } from 'next/server';
import { loginUser } from '@/modules/auth/service';
import { loginSchema } from '@/modules/auth/schema';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const validated = loginSchema.parse(body);
    const result = await loginUser(validated);

    const response = NextResponse.json(
      { success: true, user: result.user },
      { status: 200 }
    );

    // Set secure HTTP-only cookie
    response.cookies.set('arena_token', result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });

    return response;
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Invalid credentials' },
      { status: 401 }
    );
  }
}
