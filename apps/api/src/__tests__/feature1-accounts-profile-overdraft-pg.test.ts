import { desc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, journalEntries, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body: unknown, idemKey?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Feature #1 — Company Profile, FBR Mode, COA & Bank CRUD + Cash Overdraft Guard', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('manages Company Profile & live FBR mode, Bank/COA CRUD with opening balance, enforces cash overdraft guard, and records GL actor', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Hall Road Traders ${suffix}`, slug: `f1-org-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `f1-owner-${suffix}@tallymatic.pk`);

    let currentRole: 'owner' | 'manager' | 'clerk' | 'viewer' = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id,
        actorId: ownerId,
        actorRole: currentRole,
        canOverrideWarranty: currentRole === 'owner' || currentRole === 'manager',
        isOrgAdmin: currentRole === 'owner',
      }),
    });

    /* 1. Company Profile & Live FBR Fiscal Mode */
    const prof1 = (await (await app.request('/api/settings/organization')).json()) as { fiscalMode: string };
    expect(prof1.fiscalMode).toBe('off');

    currentRole = 'clerk';
    expect((await sendJson(app, 'PATCH', '/api/settings/organization', { fiscalMode: 'sandbox' })).status).toBe(403);

    currentRole = 'owner';
    const patchProf = await sendJson(app, 'PATCH', '/api/settings/organization', {
      name: 'Al-Noor Mobiles & Parts', legalName: 'Al-Noor Mobiles Pvt Ltd', ntn: '4123456-7',
      stn: '3277876123456', phone: '+92-300-4112233', address: 'Shop 14, Hall Road, Lahore',
      fiscalMode: 'sandbox', fbrPosId: 'POS-LHR-8841',
    });
    expect(patchProf.status, await patchProf.clone().text()).toBe(200);
    const updatedProf = (await patchProf.json()) as { organization: { fiscalMode: string; fbrPosId: string; ntn: string; address: string } };
    expect(updatedProf.organization.fiscalMode).toBe('sandbox');
    expect(updatedProf.organization.fbrPosId).toBe('POS-LHR-8841');
    expect(updatedProf.organization.ntn).toBe('4123456-7');
    expect(updatedProf.organization.address).toBe('Shop 14, Hall Road, Lahore');

    /* 2. COA & Bank Account CRUD with Opening Balance */
    const coa = (await (await app.request('/api/accounting/accounts')).json()) as {
      sections: Array<{ id: string; code: string }>;
      accounts: Array<{ id: string; code: string }>;
    };
    const bankSection = coa.sections.find((s) => s.code === '2309');
    const expSection = coa.sections.find((s) => s.code === '7101');
    expect(bankSection).toBeDefined();
    expect(expSection).toBeDefined();

    currentRole = 'clerk';
    expect((await sendJson(app, 'POST', '/api/accounting/accounts', { code: '230905', name: 'Blocked Bank', sectionId: bankSection?.id, isBankOrCash: true })).status).toBe(403);

    currentRole = 'owner';
    const createBankRes = await sendJson(app, 'POST', '/api/accounting/accounts', {
      code: '230905', name: 'Meezan Bank Hall Road', sectionId: bankSection?.id, isBankOrCash: true,
      allowPaymentReceipt: true, allowOverdraft: false, bankName: 'Meezan Bank',
      bankAccountNo: '0281-0104455123', iban: 'PK36MEZN0002810104455123',
      openingBalanceMajor: '150000.00', openingDate: today,
    }, `f1-bank-${suffix}`);
    expect(createBankRes.status, await createBankRes.clone().text()).toBe(201);
    const createdBank = (await createBankRes.json()) as { account: { id: string; code: string; category: string } };
    expect(createdBank.account.category).toBe('asset');

    expect((await sendJson(app, 'POST', '/api/accounting/accounts', { code: '230905', name: 'Dup Bank', sectionId: bankSection?.id, isBankOrCash: true })).status).toBe(409);

    const banksData = (await (await app.request('/api/banking/accounts')).json()) as {
      accounts: Array<{ code: string; balance: number; bankName: string | null; iban: string | null; allowOverdraft: boolean }>;
    };
    const meezan = banksData.accounts.find((a) => a.code === '230905');
    expect(meezan?.balance).toBe(150000);
    expect(meezan?.bankName).toBe('Meezan Bank');
    expect(meezan?.iban).toBe('PK36MEZN0002810104455123');
    expect(meezan?.allowOverdraft).toBe(false);

    /* 3. Centralized Cash Overdraft Guard */
    const cashOverdraw = await sendJson(app, 'POST', '/api/banking/vouchers', {
      docType: 'EP', voucherDate: today, bankAccountCode: '230901', offsetAccountCode: '710101', amountMajor: '5000.00', memo: 'Empty cashbox',
    }, `f1-od-cash-${suffix}`);
    expect(cashOverdraw.status).toBe(400);
    expect(await cashOverdraw.text()).toContain('INSUFFICIENT_CASH_BALANCE');

    const bankOverdraw = await sendJson(app, 'POST', '/api/banking/vouchers', {
      docType: 'EP', voucherDate: today, bankAccountCode: '230905', offsetAccountCode: '710101', amountMajor: '160000.00', memo: 'Exceeds 150k',
    }, `f1-od-bank-${suffix}`);
    expect(bankOverdraw.status).toBe(400);

    const validExpense = await sendJson(app, 'POST', '/api/banking/vouchers', {
      docType: 'EP', voucherDate: today, bankAccountCode: '230905', offsetAccountCode: '710101', amountMajor: '50000.00', memo: 'Within balance',
    }, `f1-ok-exp-${suffix}`);
    expect(validExpense.status, await validExpense.clone().text()).toBe(201);

    /* 4. Account Edit, Overdraft Toggle & Archive Guards */
    const cashRow = coa.accounts.find((a) => a.code === '230901');
    expect((await sendJson(app, 'PATCH', `/api/accounting/accounts/${cashRow?.id}`, { status: 'inactive' })).status).toBe(400);
    expect((await sendJson(app, 'PATCH', `/api/accounting/accounts/${createdBank.account.id}`, { status: 'inactive' })).status).toBe(400);
    expect((await sendJson(app, 'PATCH', `/api/accounting/accounts/${createdBank.account.id}`, { name: 'Meezan Bank Main OD', allowOverdraft: true })).status).toBe(200);

    const odAllowed = await sendJson(app, 'POST', '/api/banking/vouchers', {
      docType: 'EP', voucherDate: today, bankAccountCode: '230905', offsetAccountCode: '710101', amountMajor: '120000.00', memo: 'Allowed OD',
    }, `f1-od-ok-${suffix}`);
    expect(odAllowed.status, await odAllowed.clone().text()).toBe(201);

    const fuelRes = await sendJson(app, 'POST', '/api/accounting/accounts', { code: '714501', name: 'Generator Fuel & Diesel', sectionId: expSection?.id });
    expect(fuelRes.status).toBe(201);
    const fuel = (await fuelRes.json()) as { account: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/accounting/accounts/${fuel.account.id}`, { status: 'inactive' })).status).toBe(200);

    /* 5. Verify GL Actor Attribution & Balanced Trial Balance */
    const [latestJe] = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(journalEntries).where(eq(journalEntries.organizationId, org.id)).orderBy(desc(journalEntries.createdAt)).limit(1)
    );
    expect(latestJe?.createdBy).toBe(ownerId);
    expect(latestJe?.postedBy).toBe(ownerId);

    const stmts = (await (await app.request('/api/accounting/statements')).json()) as { trialBalance: { isBalanced: boolean } };
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });

  it('blocks reversal overdrafts, inactive account posting, unsafe logoUrl, huge opening balances, and payment-disable on system/PDC/unit accounts', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Interrogate Shop ${suffix}`, slug: `f1-int-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `f1-int-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    /* Unsafe logoUrl & huge opening balance rejected with 400 (never 500) */
    expect((await sendJson(app, 'PATCH', '/api/settings/organization', { logoUrl: 'javascript:alert(1)' })).status).toBe(400);
    const coa = (await (await app.request('/api/accounting/accounts')).json()) as {
      sections: Array<{ id: string; code: string }>;
      accounts: Array<{ id: string; code: string }>;
    };
    const bankSec = coa.sections.find((s) => s.code === '2309');
    const expSec = coa.sections.find((s) => s.code === '7101');
    const cashRow = coa.accounts.find((a) => a.code === '230901');
    expect((await sendJson(app, 'POST', '/api/accounting/accounts', {
      code: '230908', name: 'Huge OB', sectionId: bankSec?.id, isBankOrCash: true, openingBalanceMajor: '99999999999999999999',
    })).status).toBe(400);

    /* System account payment-receipt disable blocked */
    expect((await sendJson(app, 'PATCH', `/api/accounting/accounts/${cashRow?.id}`, { allowPaymentReceipt: false })).status).toBe(400);

    /* Fund physical cash via ER, spend it via EP, then verify reversing ER is blocked by cash guard */
    const erRes = await sendJson(app, 'POST', '/api/banking/vouchers', {
      docType: 'ER', voucherDate: today, bankAccountCode: '230901', offsetAccountCode: '410101', amountMajor: '10000.00', memo: 'Seed cash',
    }, `f1-er-${suffix}`);
    expect(erRes.status, await erRes.clone().text()).toBe(201);
    const erJson = (await erRes.json()) as { voucher: { id: string } };
    const epRes = await sendJson(app, 'POST', '/api/banking/vouchers', {
      docType: 'EP', voucherDate: today, bankAccountCode: '230901', offsetAccountCode: '710101', amountMajor: '8000.00', memo: 'Spend cash',
    }, `f1-ep-${suffix}`);
    expect(epRes.status, await epRes.clone().text()).toBe(201);
    const revRes = await sendJson(app, 'POST', `/api/accounting/journals/${erJson.voucher.id}/reverse`, {
      reversalDate: today, reason: 'Attempt overdraft via reversal',
    }, `f1-rev-${suffix}`);
    expect(revRes.status).toBe(400);
    expect(await revRes.text()).toContain('INSUFFICIENT_CASH_BALANCE');

    /* Posting to an inactive account is blocked */
    const deadExp = (await (await sendJson(app, 'POST', '/api/accounting/accounts', {
      code: '714502', name: 'Retired Expense', sectionId: expSec?.id,
    })).json()) as { account: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/accounting/accounts/${deadExp.account.id}`, { status: 'inactive' })).status).toBe(200);
    const inactivePost = await sendJson(app, 'POST', '/api/accounting/journals', {
      entryDate: today, memo: 'Post to retired expense',
      lines: [
        { accountCode: '714502', debitMajor: '100.00', creditMajor: '0.00' },
        { accountCode: '230902', debitMajor: '0.00', creditMajor: '100.00' },
      ],
    }, `f1-inact-${suffix}`);
    expect(inactivePost.status).toBe(400);
    expect(await inactivePost.text()).toMatch(/ACCOUNT_INACTIVE|INVALID_NOMINAL/);
  });
});
