import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { registerUser } from '../src/modules/auth/service';
import { GET, PUT } from '../src/app/api/users/theme/route';

/** Theme preferences are per account: saved, read back, replaced, never shared, and removed with the user. */
describe('Theme preference API', () => {
  const stamp = Date.now().toString().slice(-7);
  const users: Array<{ id: string; token: string }> = [];

  const request = (method: 'GET' | 'PUT', token?: string, body?: unknown) =>
    new NextRequest('http://localhost/api/users/theme', {
      method,
      headers: {
        ...(token ? { cookie: `arena_token=${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });

  beforeAll(async () => {
    for (const name of ['thema', 'themb']) {
      const res = await registerUser({ email: `${name}_${stamp}@arena.test`, username: `${name}${stamp}`, password: 'Password123!' });
      users.push({ id: res.user.id, token: res.token });
    }
  });

  afterAll(async () => {
    const ids = users.map((u) => u.id);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

  it('requires a signed-in user', async () => {
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await PUT(request('PUT', undefined, { theme: { kind: 'default', mode: 'dark' } }))).status).toBe(401);
  });

  it('returns no theme before the user has chosen one', async () => {
    const res = await GET(request('GET', users[0].token));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, userId: users[0].id, theme: null });
  });

  it('saves a club kit and reads it back', async () => {
    const theme = { kind: 'club', club: 'arsenal', kit: 'away' };
    const put = await PUT(request('PUT', users[0].token, { theme }));
    expect(put.status).toBe(200);
    const res = await GET(request('GET', users[0].token));
    expect((await res.json()).theme).toEqual(theme);
  });

  it('replaces the saved theme with a new choice', async () => {
    const theme = { kind: 'custom', mode: 'dark', primary: '#123abc', secondary: '#fde100' };
    expect((await PUT(request('PUT', users[0].token, { theme }))).status).toBe(200);
    const res = await GET(request('GET', users[0].token));
    expect((await res.json()).theme).toEqual(theme);
    expect(await prisma.userPreference.count({ where: { userId: users[0].id } })).toBe(1);
  });

  it("keeps each user's theme to themselves", async () => {
    expect((await PUT(request('PUT', users[1].token, { theme: { kind: 'default', mode: 'dark' } }))).status).toBe(200);
    const a = await (await GET(request('GET', users[0].token))).json();
    const b = await (await GET(request('GET', users[1].token))).json();
    expect(a.theme.kind).toBe('custom');
    expect(b.theme).toEqual({ kind: 'default', mode: 'dark' });
  });

  it('rejects invalid themes and leaves the saved one alone', async () => {
    for (const body of [
      { theme: { kind: 'club', club: 'no-such-club', kit: 'home' } },
      { theme: { kind: 'custom', mode: 'dark', primary: 'url(x)', secondary: '#000000' } },
      { theme: null },
      'not json',
    ]) {
      expect((await PUT(request('PUT', users[0].token, body))).status).toBe(400);
    }
    expect((await (await GET(request('GET', users[0].token))).json()).theme.kind).toBe('custom');
  });

  it('removes the preference when the user is deleted', async () => {
    const extra = await registerUser({ email: `themc_${stamp}@arena.test`, username: `themc${stamp}`, password: 'Password123!' });
    await PUT(request('PUT', extra.token, { theme: { kind: 'default', mode: 'dark' } }));
    expect(await prisma.userPreference.count({ where: { userId: extra.user.id } })).toBe(1);
    await prisma.session.deleteMany({ where: { userId: extra.user.id } });
    await prisma.user.delete({ where: { id: extra.user.id } });
    expect(await prisma.userPreference.count({ where: { userId: extra.user.id } })).toBe(0);
  });
});
