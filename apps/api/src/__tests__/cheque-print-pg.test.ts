import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, auditLogs, journalEntries, orgSmartSettings, postDatedCheques, suppliers, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { DEFAULT_SMART_MODULES, DEFAULT_SMART_PREFERENCES } from '../modules/platform/smart-settings-defaults.js';
import { admin, reportShop, shift } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

async function chequeFixture() {
  const f = await reportShop();
  const { supplierId, read, past } = f;
  const details = {
    direction: 'PDCP', partyId: supplierId, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, issuingBankName: 'ABC Bank',
    chequeDate: past, depositDate: shift(past, 1), amountMinor: '123450067',
  };
  const create = async (chequeNumber: string, patch = {}) => {
    const { pdc } = await read<{ pdc: { id: string } }>('banking/pdcs', { ...details, chequeNumber, ...patch });

    return 'banking/pdcs/' + pdc.id;
  };

  return { ...f, create, path: await create('PQ01') };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Supplier cheque printing', () => {
  it('serializes print requests, records reasons and rejects stale previews without posting', async () => {
    const { request, read, orgId, path, supplierId } = await chequeFixture();
    const other = await reportShop();
    const print = path + '/print';
    const preview = () => read<{ version: string; requestCount: number }>(print + '?history=1');
    const events = () => withTenantTx(db, orgId, tx => tx.select().from(auditLogs).where(eq(auditLogs.eventType, 'print_requested')));
    const journals = () => withTenantTx(db, orgId, tx => tx.select({ id: journalEntries.id }).from(journalEntries));
    const before = await journals();
    const first = { version: (await preview()).version, expectedCount: 0, confirmReprint: false };

    expect(await preview()).toMatchObject({ requestCount: 0, recent: [] });
    expect(await events()).toEqual([]);
    expect((await other.request(print, first)).status).toBe(404);

    const race = await Promise.all([request(print, first), request(print, first)]);

    expect(race.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await preview()).toMatchObject({ requestCount: 1, recent: [{ reason: null }] });

    const repeat = { ...first, expectedCount: 1, confirmReprint: true, reason: '  Paper jam  ' };

    expect((await request(print, { ...repeat, reason: '  ' })).status).toBe(400);
    expect((await request(print, { ...repeat, confirmReprint: false })).status).toBe(400);
    expect(await read(print, repeat)).toMatchObject({ requestCount: 2, recent: [{ reason: 'Paper jam' }, { reason: null }] });
    expect((await request(print, repeat)).status).toBe(409);
    await withTenantTx(db, orgId, tx => tx.update(suppliers).set({ businessName: 'Revised Payee' }).where(eq(suppliers.id, supplierId)));
    expect((await request(print, { ...repeat, expectedCount: 2 })).status).toBe(409);
    expect(await events()).toHaveLength(2);
    expect(await events()).toContainEqual(expect.objectContaining({
      entityId: path.split('/').at(-1), actorId: expect.any(String),
      diffJson: { requestNumber: 2, reason: 'Paper jam', version: first.version },
    }));
    expect(await journals()).toEqual(before);
    expect(await read('banking/overview')).toMatchObject({ pdcs: [{ status: 'received' }] });
    const { version } = await preview();

    await read(path + '/transition', { event: 'PRESENT', actionDate: today });
    expect((await request(print, { ...repeat, expectedCount: 2, version })).status).toBe(409);
    expect(await events()).toHaveLength(2);
  });

  it('requires bank details for custom cash and bank Nominals', async () => {
    const { request, orgId, create, read } = await chequeFixture();
    const { nextBankCode: code, bankSectionId: sectionId } = await read<{ nextBankCode: string; bankSectionId: string }>('banking/overview');

    await withTenantTx(db, orgId, tx => tx.insert(accounts).values({
      organizationId: orgId, sectionId, category: 'asset', code, name: 'Counter', isBankOrCash: true,
    }));

    const path = await create('Custom', { bankAccountCode: code });

    expect((await request(path + '/print')).status).toBe(409);
    expect(await read('banking/overview')).toMatchObject({ pdcs: expect.arrayContaining([expect.objectContaining({ printable: false })]) });
    await withTenantTx(db, orgId, tx => tx.update(accounts).set({ bankName: 'ABC Bank' }).where(eq(accounts.code, code)));
    expect((await request(path + '/print')).status).toBe(200);
  });

  it('returns exact unpresented payable fields with no posting or state change, rejecting stale records and other tenants', async () => {
    const { request, orgId, path, past, read, customerId, create } = await chequeFixture();
    const other = await reportShop();
    const journals = () => withTenantTx(db, orgId, tx => tx.select({ id: journalEntries.id }).from(journalEntries));
    const before = await journals();
    const print = path + '/print';
    const response = await request(print);

    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toMatchObject({
      partyName: 'Supplier One', chequeNumber: 'PQ01', chequeDate: past, issuingBankName: 'ABC Bank', amountMinor: '123450067',
    });
    expect(await read('banking/overview')).toMatchObject({ pdcs: [{ status: 'received', printable: true }] });
    expect(await journals()).toEqual(before);
    expect((await other.request(print)).status).toBe(404);
    await read(path + '/transition', { event: 'PRESENT', actionDate: today });
    expect((await request(print)).status).toBe(409);
    await read(path + '/transition', { event: 'BOUNCE', actionDate: today });
    expect((await request(print)).status).toBe(409);
    await read(path + '/transition', { event: 'STOP', actionDate: today });
    expect((await request(print)).status).toBe(409);

    const incoming = await create('RQ02', { direction: 'PDCR', partyId: customerId });
    const cash = await create('CQ01', { bankAccountCode: NOMINAL_CODES.CASH_ON_HAND });

    expect((await request(incoming + '/print')).status).toBe(404);
    expect((await request(cash + '/print')).status).toBe(409);
    const foreign = await create('FQ01');

    await withTenantTx(db, orgId, tx => tx.update(accounts).set({ currencyCode: 'USD' }).where(eq(accounts.code, NOMINAL_CODES.CURRENT_BANK)));
    expect((await request(foreign + '/print')).status).toBe(409);
    expect(await withTenantTx(db, orgId, tx => tx.select().from(postDatedCheques).where(eq(postDatedCheques.status, 'cleared')))).toEqual([]);
  });

  it('requires view, print, cost and enabled modules on the server', async () => {
    const { path, orgId, request, read } = await chequeFixture();
    const { version } = await read<{ version: string }>(path + '/print?history=1');
    const [creator] = await withTenantTx(db, orgId, tx => tx.select({ id: auditLogs.actorId }).from(auditLogs)
      .where(eq(auditLogs.entityId, path.split('/').at(-1) ?? '')));
    const body = { version, expectedCount: 0, confirmReprint: false };
    const check = (actions: string[], hideCostAndMargin = false, post = false) => createApp({
      db, adminDb: admin, resolveSession: async () => ({
        organizationId: orgId, actorId: creator?.id ?? '', actorRole: 'manager', isOrgAdmin: false, canOverrideWarranty: false,
        permissions: { pdc_payable: actions, bank_accounts: ['view'], cost_visibility: ['view'] }, hideCostAndMargin,
      }),
    }).request('/api/' + path + '/print', post ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : undefined);

    expect((await check(['view'], false, true)).status).toBe(403);
    expect((await check(['print'], false, true)).status).toBe(403);
    expect((await check(['view', 'print'], true, true)).status).toBe(403);
    expect((await check(['view'])).status).toBe(403);
    expect((await check(['print'])).status).toBe(403);
    expect((await check(['view', 'print'], true)).status).toBe(403);
    expect((await check(['view', 'print'])).status).toBe(200);
    expect((await check(['view', 'print'], false, true)).status).toBe(200);
    for (const expectedCount of [1, 2, 3]) {
      await read(path + '/print', { ...body, expectedCount, confirmReprint: true, reason: 'Retry ' + expectedCount });
    }

    expect(await read(path + '/print?history=1')).toMatchObject({
      requestCount: 4, recent: [{ reason: 'Retry 3' }, { reason: 'Retry 2' }, { reason: 'Retry 1' }],
    });
    await withTenantTx(db, orgId, tx => tx.insert(orgSmartSettings).values({
      organizationId: orgId, modulesJson: { ...DEFAULT_SMART_MODULES, chequePrinting: false }, preferencesJson: DEFAULT_SMART_PREFERENCES,
    }).onConflictDoUpdate({
      target: orgSmartSettings.organizationId, set: { modulesJson: { ...DEFAULT_SMART_MODULES, chequePrinting: false } },
    }));
    expect((await request(path + '/print')).status).toBe(403);
    expect((await request(path + '/print', body)).status).toBe(403);
  });
});
