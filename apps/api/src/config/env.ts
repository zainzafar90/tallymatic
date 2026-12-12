import { z } from 'zod';

const envSchema = z.object({
  RELEASE_SHA: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4001),
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_ADMIN_URL: z.string().min(1).optional(),
  DATABASE_AUTH_URL: z.string().min(1).optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  WEBHOOK_ENCRYPTION_KEY: z.string().min(32).optional(),
  BILLING_ADMIN_SECRET: z.string().min(16).optional(),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  BETTER_AUTH_URL: z.string().url().default('http://127.0.0.1:4001'),
  CORS_ORIGINS: z.string().default('http://127.0.0.1:4000,http://localhost:4000'),
  ALLOW_DEV_SESSION_FALLBACK: z.enum(['true', 'false']).default('false'),
  SEED_DEMO_SHOP: z.enum(['true', 'false']).default('false'),
  SERVE_WEB_DIST: z.enum(['true', 'false']).default('false'),
});

export interface ApiConfig {
  releaseSha?: string;
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  databaseAdminUrl: string;
  databaseAuthUrl: string;
  betterAuthSecret: string;
  webhookEncryptionKey: string;
  billingAdminSecret: string | null;
  trustProxyHops: number;
  betterAuthUrl: string;
  corsOrigins: string[];
  allowDevSessionFallback: boolean;
  seedDemoShop: boolean;
  serveWebDist: boolean;
}

export function loadApiConfig(rawEnv: Record<string, string | undefined> = process.env): ApiConfig {
  const parsed = envSchema.parse(rawEnv);
  const corsOrigins = parsed.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== '*');

  if (parsed.NODE_ENV === 'production') {
    if (!parsed.DATABASE_URL) {
      throw new Error('DATABASE_URL is required in production');
    }

    if (!parsed.DATABASE_ADMIN_URL) {
      throw new Error('DATABASE_ADMIN_URL is required in production');
    }

    if (!parsed.DATABASE_AUTH_URL) {
      throw new Error('DATABASE_AUTH_URL is required in production');
    }

    if (!parsed.BETTER_AUTH_SECRET) {
      throw new Error('BETTER_AUTH_SECRET (>=32 chars) is required in production');
    }

    if (!parsed.WEBHOOK_ENCRYPTION_KEY) {
      throw new Error('WEBHOOK_ENCRYPTION_KEY (>=32 chars) is required in production');
    }

    if (corsOrigins.length === 0) {
      throw new Error('Explicit CORS_ORIGINS (non-wildcard) is required in production');
    }

    if (parsed.ALLOW_DEV_SESSION_FALLBACK === 'true') {
      throw new Error('ALLOW_DEV_SESSION_FALLBACK cannot be enabled in production');
    }

    if (parsed.SEED_DEMO_SHOP === 'true') {
      throw new Error('SEED_DEMO_SHOP cannot be enabled in production');
    }
  }

  const databaseAdminUrl =
    parsed.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
  const betterAuthSecret =
    parsed.BETTER_AUTH_SECRET ?? 'dev-only-insecure-secret-replace-before-prod-32chars';

  return {
    nodeEnv: parsed.NODE_ENV,
    releaseSha: parsed.RELEASE_SHA,
    port: parsed.PORT,
    databaseUrl:
      parsed.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount',
    databaseAdminUrl,
    databaseAuthUrl: parsed.DATABASE_AUTH_URL ?? databaseAdminUrl,
    betterAuthSecret,
    webhookEncryptionKey: parsed.WEBHOOK_ENCRYPTION_KEY ?? `dev-webhook-key:${betterAuthSecret}`,
    billingAdminSecret: parsed.BILLING_ADMIN_SECRET ?? null,
    trustProxyHops: parsed.TRUST_PROXY_HOPS,
    betterAuthUrl: parsed.BETTER_AUTH_URL,
    corsOrigins: corsOrigins.length > 0 ? corsOrigins : ['http://127.0.0.1:4000'],
    allowDevSessionFallback:
      parsed.NODE_ENV !== 'production' && parsed.ALLOW_DEV_SESSION_FALLBACK === 'true',
    seedDemoShop: parsed.NODE_ENV !== 'production' && parsed.SEED_DEMO_SHOP === 'true',
    serveWebDist: parsed.NODE_ENV === 'production' || parsed.SERVE_WEB_DIST === 'true',
  };
}
