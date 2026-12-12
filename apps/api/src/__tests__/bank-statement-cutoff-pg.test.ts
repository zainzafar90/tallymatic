import { expect, it } from 'vitest';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { shop, today } from './workflow-shop.fixture.js';

it.skipIf(!process.env.RUN_PG_TESTS)('keeps matching history on the statement date while preserving the write cutoff', async () => {
  const { request, past } = await shop();
  const deposit = await request('banking/vouchers', {
    docType: 'ER', voucherDate: past, bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    offsetAccountCode: NOMINAL_CODES.SALES_INCOME, amountMajor: '123.45', memo: 'Counter income',
  });

  expect(deposit.status).toBe(201);
  const overview = await (await request('banking/overview')).json() as { bankAccounts: Array<{ code: string; id: string }> };
  const bankAccountId = overview.bankAccounts.find(a => a.code === NOMINAL_CODES.CURRENT_BANK)?.id;
  const workspace = async (date: string) => {
    const response = await request('banking/accounts/' + bankAccountId + '/reconciliation?asOfDate=' + date);

    expect(response.status).toBe(200);

    return await response.json() as { unreconciledLines: Array<{ id: string }> };
  };
  const earlier = await workspace(past);
  const input = {
    bankAccountId, statementDate: today, statementBalanceMajor: '123.45',
    reconciledLineIds: earlier.unreconciledLines.map(l => l.id),
  };

  expect(input.reconciledLineIds).toHaveLength(1);
  expect((await request('banking/reconciliations', input)).status).toBe(201);
  expect(await workspace(past)).toEqual(earlier);
  expect(earlier.unreconciledLines).toMatchObject([{ netMinor: '12345' }]);
  expect(await workspace(today)).toMatchObject({
    priorReconciledMinor: '12345', unreconciledLines: [], history: [{ differenceMinor: '0' }],
  });
  expect((await request('banking/reconciliations', { ...input, statementDate: past })).status).toBe(400);
});
