import { createHash } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { organization, twoFactor } from 'better-auth/plugins';
import { createPgPool } from '@tallymatic/db';

export function createAuth(databaseUrl: string): { handler: (request: Request) => Promise<Response> } {
  const pool = createPgPool(databaseUrl);

  return betterAuth({
    database: pool,
    secret: process.env.BETTER_AUTH_SECRET ?? 'tallymatic-local-dev-secret-change-in-production-32chars',
    baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:4001',
    basePath: '/api/auth',
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    plugins: [
      organization(),
      twoFactor({ issuer: 'Tallymatic ERP' }),
    ],
  });
}

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}
