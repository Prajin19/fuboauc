import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser, logoutUser } from '../src/modules/auth/service';
import { redirectSignedInToDashboard } from '../src/lib/signed-in-redirect';

/**
 * The landing, sign-in and register pages send someone who is already signed in straight to the
 * dashboard (a new tab opened on the site must not show the sign-in page). Only a live session
 * counts: no cookie, a logged-out session or a forged token still shows the page.
 */

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  })
);
vi.mock('next/headers', () => ({
  cookies: () => ({ get: (name: string) => (name === 'arena_token' && cookie.value ? { value: cookie.value } : undefined) }),
}));
vi.mock('next/navigation', () => ({ redirect }));

const stamp = Date.now().toString().slice(-7);
const userIds: string[] = [];

async function signedInToken(tag: string) {
  const res = await registerUser({
    email: `sir_${tag}_${stamp}@fixture.test`,
    username: `sir${tag}${stamp}`.slice(0, 20),
    password: 'Password123!',
  });
  userIds.push(res.user.id);
  return res.token;
}

beforeEach(() => {
  cookie.value = undefined;
  redirect.mockClear();
});

afterAll(async () => {
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe('signed-in visitors skip the landing and sign-in pages', () => {
  it('sends a visitor with a live session to the dashboard', async () => {
    cookie.value = await signedInToken('a');
    await expect(redirectSignedInToDashboard()).rejects.toThrow('NEXT_REDIRECT /dashboard');
    expect(redirect).toHaveBeenCalledWith('/dashboard');
  });

  it('shows the page without a session cookie', async () => {
    await expect(redirectSignedInToDashboard()).resolves.toBeUndefined();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('shows the page after logging out (the old cookie no longer counts), so the dashboard cannot bounce back here', async () => {
    const token = await signedInToken('b');
    await logoutUser(token);
    cookie.value = token;
    await expect(redirectSignedInToDashboard()).resolves.toBeUndefined();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('shows the page for a forged or broken token', async () => {
    cookie.value = 'not-a-real-token';
    await expect(redirectSignedInToDashboard()).resolves.toBeUndefined();
    expect(redirect).not.toHaveBeenCalled();
  });
});
