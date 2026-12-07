import crypto from 'crypto';

/**
 * Tests always sign/verify JWTs with a fresh random secret generated per run.
 * This keeps tests independent of whatever JWT_SECRET is in .env (which must
 * never be a known/published value) and never writes or logs a secret.
 */
process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
