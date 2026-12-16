import { prisma } from '@/lib/prisma';
import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  verifySessionToken,
} from '@/lib/auth';
import { RegisterInput, LoginInput, AuthResponse, AuthUser } from './types';

export async function registerUser(input: RegisterInput): Promise<AuthResponse> {
  const existingEmail = await prisma.user.findUnique({
    where: { email: input.email.toLowerCase().trim() },
  });
  if (existingEmail) {
    throw new Error('An account with this email address already exists');
  }

  const existingUsername = await prisma.user.findUnique({
    where: { username: input.username.trim() },
  });
  if (existingUsername) {
    throw new Error('This username is already taken');
  }

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.user.create({
    data: {
      email: input.email.toLowerCase().trim(),
      username: input.username.trim(),
      passwordHash,
      avatarUrl: input.avatarUrl || null,
      bio: input.bio || null,
    },
    select: {
      id: true,
      email: true,
      username: true,
      role: true,
      avatarUrl: true,
      bio: true,
      createdAt: true,
    },
  });

  const token = generateSessionToken({
    userId: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
  });

  // Create persistent session in DB
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await prisma.session.create({
    data: {
      userId: user.id,
      token,
      expiresAt,
    },
  });

  return {
    user: user as AuthUser,
    token,
  };
}

export async function loginUser(input: LoginInput): Promise<AuthResponse> {
  const identifier = input.identifier.trim();
  const isEmail = identifier.includes('@');

  // AI managers of practice auctions never sign in.
  const user = await prisma.user.findFirst({
    where: isEmail
      ? { email: identifier.toLowerCase(), isBot: false }
      : { username: identifier, isBot: false },
  });

  if (!user) {
    throw new Error('Invalid credentials provided');
  }

  const isValidPassword = await verifyPassword(input.password, user.passwordHash);
  if (!isValidPassword) {
    throw new Error('Invalid credentials provided');
  }

  const token = generateSessionToken({
    userId: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
  });

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await prisma.session.create({
    data: {
      userId: user.id,
      token,
      expiresAt,
    },
  });

  const authUser: AuthUser = {
    id: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    createdAt: user.createdAt,
  };

  return {
    user: authUser,
    token,
  };
}

export async function getCurrentUser(token: string): Promise<AuthUser | null> {
  if (!token) return null;

  const payload = verifySessionToken(token);
  if (!payload) return null;

  const session = await prisma.session.findUnique({
    where: { token },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          role: true,
          avatarUrl: true,
          bio: true,
          createdAt: true,
        },
      },
    },
  });

  if (!session || session.expiresAt < new Date()) {
    return null;
  }

  return session.user as AuthUser;
}

export async function logoutUser(token: string): Promise<boolean> {
  if (!token) return true;
  try {
    await prisma.session.deleteMany({
      where: { token },
    });
    return true;
  } catch {
    return false;
  }
}
