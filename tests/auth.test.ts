import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { registerUser, loginUser, getCurrentUser, logoutUser } from '../src/modules/auth/service';
import { getUserDashboard, updateUserProfile } from '../src/modules/users/service';

describe('Phase 1 — Authentication & User Management Service Tests', () => {
  const testEmail = `test_manager_${Date.now()}@arena.com`;
  const testUsername = `manager_${Date.now().toString().slice(-6)}`;
  const testPassword = 'Password123!';
  let createdUserId: string;
  let sessionToken: string;

  afterAll(async () => {
    // Cleanup created test records
    if (createdUserId) {
      await prisma.session.deleteMany({ where: { userId: createdUserId } });
      await prisma.user.deleteMany({ where: { id: createdUserId } });
    }
  });

  it('should successfully register a new user with hashed password and session', async () => {
    const response = await registerUser({
      email: testEmail,
      username: testUsername,
      password: testPassword,
      bio: 'Visionary squad builder',
    });

    expect(response).toBeDefined();
    expect(response.user).toBeDefined();
    expect(response.user.email).toBe(testEmail);
    expect(response.user.username).toBe(testUsername);
    expect(response.token).toBeDefined();

    createdUserId = response.user.id;
    sessionToken = response.token;

    // Verify user in database
    const dbUser = await prisma.user.findUnique({
      where: { id: createdUserId },
    });
    expect(dbUser).toBeDefined();
    expect(dbUser?.passwordHash).not.toBe(testPassword); // Must be securely hashed
  });

  it('should prevent duplicate user registration with same email or username', async () => {
    // Same email
    await expect(
      registerUser({
        email: testEmail,
        username: `diff_${Date.now()}`,
        password: testPassword,
      })
    ).rejects.toThrow(/already exists/i);

    // Same username
    await expect(
      registerUser({
        email: `diff_${Date.now()}@arena.com`,
        username: testUsername,
        password: testPassword,
      })
    ).rejects.toThrow(/already taken/i);
  });

  it('should authenticate user with valid credentials via email', async () => {
    const loginRes = await loginUser({
      identifier: testEmail,
      password: testPassword,
    });

    expect(loginRes.user.id).toBe(createdUserId);
    expect(loginRes.token).toBeDefined();
  });

  it('should authenticate user with valid credentials via username', async () => {
    const loginRes = await loginUser({
      identifier: testUsername,
      password: testPassword,
    });

    expect(loginRes.user.id).toBe(createdUserId);
    expect(loginRes.token).toBeDefined();
  });

  it('should reject login with invalid password', async () => {
    await expect(
      loginUser({
        identifier: testUsername,
        password: 'wrong_password_999',
      })
    ).rejects.toThrow(/invalid credentials/i);
  });

  it('should verify and return user profile from active session token', async () => {
    const user = await getCurrentUser(sessionToken);
    expect(user).toBeDefined();
    expect(user?.id).toBe(createdUserId);
    expect(user?.username).toBe(testUsername);
  });

  it('should load dashboard data for the authenticated user', async () => {
    const dashboard = await getUserDashboard(createdUserId);
    expect(dashboard).toBeDefined();
    expect(dashboard.user.id).toBe(createdUserId);
    expect(Array.isArray(dashboard.availableRooms)).toBe(true);
    expect(Array.isArray(dashboard.joinedRooms)).toBe(true);
    expect(Array.isArray(dashboard.createdRooms)).toBe(true);
    expect(Array.isArray(dashboard.teamMemberships)).toBe(true);
  });

  it('should allow user to update their tactical profile', async () => {
    const updated = await updateUserProfile(createdUserId, {
      bio: 'High pressing & possession football',
    });

    expect(updated.bio).toBe('High pressing & possession football');
  });

  it('should successfully invalidate session on logout', async () => {
    const loggedOut = await logoutUser(sessionToken);
    expect(loggedOut).toBe(true);

    const checkUser = await getCurrentUser(sessionToken);
    expect(checkUser).toBeNull();
  });
});
