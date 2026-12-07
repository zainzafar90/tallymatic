import { createHash, randomUUID } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins';
import {
  authAccounts,
  authSessions,
  authTwoFactors,
  authVerifications,
  createDb,
  users,
} from '@tallymatic/db';

export interface AuthSessionResult {
  user?: { id: string; email?: string };
  session?: { id?: string; activeOrganizationId?: string | null };
}

export interface TallymaticAuth {
  handler: (request: Request) => Promise<Response>;
  getSession: (headers: Headers) => Promise<AuthSessionResult | null>;
}

export function createAuth(options: {
  databaseUrl: string;
  secret: string;
  baseUrl: string;
  trustedOrigins?: string[];
  isProduction?: boolean;
}): TallymaticAuth {
  const authDb = createDb(options.databaseUrl);
  const instance = betterAuth({
    database: drizzleAdapter(authDb, {
      provider: 'pg',
      schema: {
        user: users,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
        twoFactor: authTwoFactors,
      },
    }),
    secret: options.secret,
    baseURL: options.baseUrl,
    basePath: '/api/auth',
    trustedOrigins: options.trustedOrigins,
    advanced: {
      useSecureCookies: Boolean(options.isProduction),
      database: {
        generateId: () => randomUUID(),
      },
    },
    session: {
      additionalFields: {
        activeOrganizationId: {
          type: 'string',
          required: false,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    plugins: [twoFactor({ issuer: 'Tallymatic ERP' })],
  });

  return {
    handler: (request: Request) => instance.handler(request),
    getSession: async (headers: Headers) => {
      const result = await instance.api.getSession({ headers });

      if (!result) {
        return null;
      }

      return result as AuthSessionResult;
    },
  };
}

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}
