import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/modules/auth/service';

/**
 * For the pages meant for signed-out visitors (landing, sign in, register): a visitor who is
 * already signed in goes straight to the dashboard. The session is checked like /api/auth/me
 * (token and session row), so an expired or logged-out cookie still sees the page and the
 * dashboard's own redirect to /login cannot bounce back here. If the check itself fails, the
 * page is shown as usual.
 */
export async function redirectSignedInToDashboard(): Promise<void> {
  const token = cookies().get('arena_token')?.value;
  if (!token) return;
  let signedIn = false;
  try {
    signedIn = (await getCurrentUser(token)) !== null;
  } catch {
    signedIn = false;
  }
  // redirect() works by throwing, so it stays outside the try.
  if (signedIn) redirect('/dashboard');
}
