import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const TOKEN_EXPIRY = '7d';
const JWT_ALGORITHM = 'HS256' as const;

/** Minimum accepted length for JWT_SECRET (characters). */
export const MIN_JWT_SECRET_LENGTH = 32;

/**
 * SHA-256 digests of secret values that have been published (hard-coded in an
 * earlier version of the source, docker-compose.yml, or .env.example). Any
 * deployment still using one of them must rotate; the plaintext values are
 * deliberately not kept in source.
 */
const KNOWN_INSECURE_SECRET_DIGESTS = new Set<string>([
  '24a95a5b0fbaa7d7c65faf2a1ba4194a049a1e5ee18745f5f920176a42d9c86e',
  '95d2419a7d18f52295bb7d4506fe7f56f97de7bf00b8eb9db5e70271369faf52',
]);

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigurationError';
  }
}

export interface TokenPayload {
  userId: string;
  email: string;
  username: string;
  role: string;
  jti?: string;
  exp?: number;
  iat?: number;
}

/**
 * Returns the configured JWT signing secret.
 * Fails closed: throws AuthConfigurationError (never falls back to a default)
 * when JWT_SECRET is missing, too short, or a known-published value.
 * Error messages never include the secret itself.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.trim() === '') {
    throw new AuthConfigurationError(
      'JWT_SECRET is not configured. Set a random secret of at least ' +
        `${MIN_JWT_SECRET_LENGTH} characters in the environment.`
    );
  }

  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new AuthConfigurationError(
      `JWT_SECRET is too short (minimum ${MIN_JWT_SECRET_LENGTH} characters).`
    );
  }

  const digest = crypto.createHash('sha256').update(secret).digest('hex');
  if (KNOWN_INSECURE_SECRET_DIGESTS.has(digest)) {
    throw new AuthConfigurationError(
      'JWT_SECRET is set to a publicly known value and must be rotated to a new random secret.'
    );
  }

  return secret;
}

/**
 * Validates authentication configuration at process startup (fail fast).
 */
export function assertAuthConfiguration(): void {
  getJwtSecret();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateSessionToken(payload: TokenPayload): string {
  const jti = crypto.randomUUID();
  const { userId, email, username, role } = payload;
  return jwt.sign({ userId, email, username, role, jti }, getJwtSecret(), {
    expiresIn: TOKEN_EXPIRY,
    algorithm: JWT_ALGORITHM,
  });
}

/**
 * Verifies a token's signature, algorithm and expiry.
 * Returns null for any invalid, expired or malformed token.
 * Throws AuthConfigurationError if the server secret is misconfigured
 * (so misconfiguration is never mistaken for "token invalid").
 *
 * NOTE: this only proves the token was issued by this server. Callers that
 * grant access must ALSO confirm the matching Session row is still active
 * (see getCurrentUser for HTTP and src/server/socket/socket-auth.ts for sockets).
 */
export function verifySessionToken(token: string): TokenPayload | null {
  const secret = getJwtSecret();
  if (!token || typeof token !== 'string') return null;

  try {
    const decoded = jwt.verify(token, secret, { algorithms: [JWT_ALGORITHM] });
    if (
      !decoded ||
      typeof decoded !== 'object' ||
      typeof (decoded as any).userId !== 'string' ||
      (decoded as any).userId.length === 0
    ) {
      return null;
    }
    return decoded as TokenPayload;
  } catch {
    return null;
  }
}
