import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { createDb, supplierBills, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop } from './workflow-shop.fixture.js';

export const admin = createDb(loadApiConfig().databaseAdminUrl);

export function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

export async function reportShop() {
  const fixture = await shop();
  const { orgId, request } = fixture;
  const [bill] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills));

  await admin.execute(sql`UPDATE organizations SET stn = 'TEST', ntn = 'TEST' WHERE id = ${orgId}`);

  async function read<T>(path: string, body?: object) {
    const response = await request(path, body);

    expect(response.ok, await response.clone().text()).toBe(true);

    return await response.json() as T;
  }

  async function report(input: object) {
    const { report } = await read<{ report: ReportExecutionResult }>('reports/run', input);

    return report.rows;
  }

  return { ...fixture, read, report, billId: bill?.id };
}
