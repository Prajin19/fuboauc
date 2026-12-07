import { prisma } from '../../src/lib/prisma';
import { generateSessionToken, TokenPayload } from '../../src/lib/auth';

/**
 * Issues a session token exactly the way real login/registration does:
 * a signed JWT AND a persisted, active Session row.
 *
 * Socket connections now require both, so tests must not mint bare JWTs
 * (a bare JWT without a Session is precisely the forged-token case that the
 * server rejects).
 */
export async function issueSessionToken(payload: TokenPayload): Promise<string> {
  const token = generateSessionToken(payload);
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);
  await prisma.session.create({
    data: { userId: payload.userId, token, expiresAt },
  });
  return token;
}
