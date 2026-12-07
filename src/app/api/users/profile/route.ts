import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import { updateUserProfile } from '@/modules/users/service';
import { updateProfileSchema } from '@/modules/auth/schema';

export async function PUT(req: NextRequest) {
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
    const validated = updateProfileSchema.parse(body);
    const updated = await updateUserProfile(user.id, validated);

    return NextResponse.json({ success: true, user: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update profile' },
      { status: 400 }
    );
  }
}
