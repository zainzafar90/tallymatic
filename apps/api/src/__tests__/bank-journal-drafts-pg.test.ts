import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { journalEntries, withTenantTx } from '@tezaccount/db';
import type { DocumentDraftRef, SavedDocumentDraft } from '@tezaccount/shared';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Banking and Journal drafts', () => {
  it('keeps a draft on failure, rejects a stale revision and only posts once', async () => {
    const { request, orgId } = await shop();
    const count = async () => (await withTenantTx(db, orgId, tx => tx.select({ id: journalEntries.id }).from(journalEntries)
      .where(eq(journalEntries.organizationId, orgId)))).length;
    const initial = await count();
    const path = 'drafts/journal';
    const payload = {
      kind: 'journal', entryDate: today, memo: 'Reclassification',
      lines: [
        { accountCode: codes.SUPPLIES_EXPENSE, debit: '100.02', credit: '' },
        { accountCode: codes.WARRANTY_EXPENSE, credit: '', debit: '' },
      ],
    };
    const save = (source?: DocumentDraftRef) => request(path, { name: 'Reclass', template: false, payload, source });
    const saved = await save();

    expect(saved.status).toBe(200);
    const first = await saved.json() as DocumentDraftRef;
    const next = await (await save(first)).json() as DocumentDraftRef;

    expect(next.revision).toBe(2);
    expect((await save(first)).status).toBe(409);
    expect(await count()).toBe(initial);
    const post = (draft: DocumentDraftRef, creditMajor = '100.02') => request('accounting/journals', {
      draft, entryDate: today, memo: payload.memo, lines: [
        { accountCode: codes.SUPPLIES_EXPENSE, debitMajor: '100.02' },
        { accountCode: codes.WARRANTY_EXPENSE, creditMajor },
      ],
    });

    expect((await post(first)).status).toBe(409);
    expect((await post(next, '100.01')).ok).toBe(false);
    expect((await request(path + '/' + next.id)).status).toBe(200);
    const posts = await Promise.all([post(next), post(next)]);

    expect(posts.map(p => p.status)).toEqual([201, 201]);
    expect(await count()).toBe(initial + 1);
    expect((await post(next, '90')).status).toBe(409);
    expect((await request(path + '/' + next.id)).status).toBe(404);
    await assertTenantInvariants(db, orgId, 'draft journal');
  });

  it('keeps dates and exchange rates out of templates and binds each Banking document to its own posting path', async () => {
    const { request, orgId } = await shop();
    const fromCode = codes.CASH_ON_HAND;
    const toCode = codes.CURRENT_BANK;
    const memo = 'Counter cash';
    const save = async (kind: string, template = false) => {
      const response = await request('drafts/' + kind, {
        template, name: memo, payload: {
          kind, entryDate: today, fromCode, toCode, offsetCode: codes.SALES_INCOME, exchangeRate: '120', amount: '50', memo,
        },
      });

      expect(response.status).toBe(200);

      return await response.json() as DocumentDraftRef;
    };
    const template = await save('transfer', true);
    const read = () => request('drafts/transfer/' + template.id);
    const copy = await (await read()).json() as SavedDocumentDraft;

    expect(copy.payload).toMatchObject({ entryDate: '', exchangeRate: '', memo, fromCode, toCode });
    const transfer = (draft: DocumentDraftRef) => request('banking/transfers', {
      draft, transferDate: today, fromAccountCode: fromCode, toAccountCode: toCode, amountMajor: '50', memo,
    });
    const voucher = (draft: DocumentDraftRef, docType: 'EP' | 'ER') => request('banking/vouchers', {
      draft, docType, voucherDate: today, bankAccountCode: fromCode, amountMajor: docType === 'ER' ? '200' : '20',
      offsetAccountCode: docType === 'ER' ? codes.SALES_INCOME : codes.SUPPLIES_EXPENSE, memo,
    });
    const deposit = await save('bank_receipt');

    expect((await voucher(deposit, 'EP')).status).toBe(409);
    expect((await voucher(deposit, 'ER')).status).toBe(201);
    expect((await voucher(await save('bank_payment'), 'EP')).status).toBe(201);
    expect((await transfer(template)).status).toBe(409);
    const draft = await save('transfer');

    expect((await transfer(draft)).status).toBe(201);
    expect(await (await transfer(draft)).json()).toMatchObject({ replayed: true });
    expect((await read()).status).toBe(200);
    expect((await request('drafts/transfer/' + draft.id)).status).toBe(404);
    await assertTenantInvariants(db, orgId, 'Banking drafts');
  });
});
