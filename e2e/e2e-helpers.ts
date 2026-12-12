import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { createDb } from '../packages/db/src/index.js';
import { assertTenantInvariants } from '../apps/api/src/__tests__/tenant-invariants.oracle.js';

const E2E_PG_HOST = process.env.E2E_PG_HOST ?? '127.0.0.1';
const E2E_PG_PORT = process.env.E2E_PG_PORT ?? '5432';
const E2E_DB_NAME = process.env.E2E_DB_NAME ?? 'tezaccount_e2e_pw';
const E2E_APP_DB_URL =
  process.env.E2E_DATABASE_URL ??
  `postgresql://tezaccount_app:tezaccount_app_dev@${E2E_PG_HOST}:${E2E_PG_PORT}/${E2E_DB_NAME}`;

let sharedAppDb: ReturnType<typeof createDb> | null = null;

export function getE2eAppDb() {
  if (!sharedAppDb) {
    sharedAppDb = createDb(E2E_APP_DB_URL);
  }

  return sharedAppDb;
}

export function attachBrowserErrorGuards(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
    }
  });

  return {
    assertClean(opts?: { allowHttpStatuses?: number[] }) {
      const allowed = opts?.allowHttpStatuses ?? [];
      const unexpectedConsole = consoleErrors.filter(
        (msg) => !allowed.some((code) => msg.includes(`status of ${code}`))
      );

      expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toEqual([]);
      expect(unexpectedConsole, `Console errors: ${unexpectedConsole.join('; ')}`).toEqual([]);
      expect(serverErrors, `HTTP 5xx responses: ${serverErrors.join('; ')}`).toEqual([]);
    },
  };
}

export async function getActiveOrgId(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/session');

  expect(res.ok()).toBe(true);
  const body = (await res.json()) as { organization?: { id?: string } };
  const orgId = body.organization?.id ?? '';

  expect(orgId).toMatch(/^[0-9a-f-]{36}$/i);

  return orgId;
}

export async function enableModulesForE2e(request: APIRequestContext): Promise<void> {
  const res = await request.get('/api/settings/smart');

  expect(res.ok()).toBe(true);
  const current = (await res.json()) as {
    preset?: string;
    modules?: Record<string, boolean>;
    preferences?: Record<string, unknown>;
  };

  const put = await request.put('/api/settings/smart', {
    data: {
      preset: current.preset ?? 'wholesale',
      modules: {
        ...(current.modules ?? {}),
        fx: true,
        fixedAssets: true,
        manufacturing: true,
        pos: true,
      },
      preferences: {
        ...(current.preferences ?? {}),
        allowPosCreditSales: true,
      },
    },
  });

  expect(put.ok()).toBe(true);
}

export async function assertE2eTenantInvariants(request: APIRequestContext, stage: string): Promise<void> {
  const orgId = await getActiveOrgId(request);

  await assertTenantInvariants(getE2eAppDb(), orgId, stage);
}
