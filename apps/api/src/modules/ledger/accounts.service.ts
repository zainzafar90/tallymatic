import { and, eq, inArray } from 'drizzle-orm';
import { convertTxnToBaseMinor } from '@tezaccount/accounting-core';
import {
  accountSections, accounts, auditLogs, businessUnits, postDatedCheques, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { toMinor, type CreateAccountInput, type UpdateAccountInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { assertActorPermission, resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { resolveEffectiveExchangeRateTx, resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { queryAccountBalancesMapTx } from './accounts.query.js';
import { postJournalInTx } from './journal-writer.js';
import { NOMINAL_CODES } from './nominal-codes.js';

export interface CreateAccountCommand extends CreateAccountInput {
  organizationId: string;
  actorId?: string;
  actorIsOrgAdmin?: boolean;
  actorPermissions?: Record<string, string[]>;
  idempotencyKey?: string;
}

export async function createAccount(db: TezAccountDb, input: CreateAccountCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId, scope: 'coa_create_account', idempotencyKey: input.idempotencyKey,
      requestPayload: { code: input.code, name: input.name, sectionId: input.sectionId, openingBalanceMajor: input.openingBalanceMajor ?? null },
      statusCode: 201,
      execute: async () => {
        const [section] = await tx.select().from(accountSections).where(and(eq(accountSections.id, input.sectionId), eq(accountSections.organizationId, input.organizationId))).limit(1);

        if (!section) {
          throw new NotFoundError('Account section not found');
        }

        const isBank = input.isBankOrCash || section.code === '2309';

        assertActorPermission(
          input.actorPermissions,
          input.actorIsOrgAdmin,
          isBank ? 'bank_accounts' : 'coa_nominals',
          'add'
        );

        const [dup] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.organizationId, input.organizationId), eq(accounts.code, input.code))).limit(1);

        if (dup) {
          throw new StateConflictError(`Account code ${input.code} already exists`, 'DUPLICATE_ACCOUNT_CODE');
        }

        if (isBank && section.category !== 'asset') {
          throw new DomainError('Bank and cash accounts must belong to an Asset section', 400, 'INVALID_BANK_SECTION');
        }

        const currencyCode = input.currencyCode.toUpperCase();
        const [created] = await tx.insert(accounts).values({
          organizationId: input.organizationId, sectionId: section.id, category: section.category,
          code: input.code, name: input.name, description: input.description, currencyCode,
          isBankOrCash: isBank, allowPaymentReceipt: isBank ? input.allowPaymentReceipt : false,
          allowOverdraft: isBank ? input.allowOverdraft : false,
          bankName: input.bankName, bankAccountNo: input.bankAccountNo, iban: input.iban,
          isControlAccount: false, isSystemAccount: false, status: 'active',
        }).returning();

        if (!created) {
          throw new DomainError('Failed to create account', 500, 'ACCOUNT_INSERT_FAILED');
        }

        if (input.openingBalanceMajor !== undefined) {
          const [defaults, baseCtx] = await Promise.all([
            resolveTenantDefaultsTx(tx, input.organizationId),
            resolveOrgBaseCurrencyTx(tx, input.organizationId),
          ]);
          const openingDate = input.openingDate ?? todayIsoDate();
          const isForeign = created.currencyCode !== baseCtx.baseCurrency;
          const fx = isForeign
            ? await resolveEffectiveExchangeRateTx(tx, { organizationId: input.organizationId, currencyCode: created.currencyCode, asOfDate: openingDate, explicitRate: input.openingExchangeRate })
            : null;
          const txnDigits = fx ? fx.foreignDigits : baseCtx.baseDigits;
          const openingTxn = toMinor(input.openingBalanceMajor, txnDigits);

          if (openingTxn !== 0n) {
            const isDebitNormal = section.category === 'asset' || section.category === 'expense';
            const absTxn = openingTxn < 0n ? -openingTxn : openingTxn;
            const absBase = fx ? convertTxnToBaseMinor(absTxn, fx.rateStr, fx.foreignDigits, baseCtx.baseDigits) : absTxn;
            const postDebit = (isDebitNormal && openingTxn > 0n) || (!isDebitNormal && openingTxn < 0n);

            await postJournalInTx(tx, {
              organizationId: input.organizationId, branchId: defaults.branchId, actorId: input.actorId,
              voucherType: 'JN', entryDate: openingDate, reference: `OB-${created.code}`,
              memo: `Opening balance for ${created.code} · ${created.name}`,
              lines: [
                {
                  accountCode: created.code, currencyCode: created.currencyCode, exchangeRate: fx?.rateStr,
                  debitTxnMinor: postDebit ? absTxn : 0n, creditTxnMinor: postDebit ? 0n : absTxn,
                  debitBaseMinor: postDebit ? absBase : 0n, creditBaseMinor: postDebit ? 0n : absBase,
                },
                { accountCode: NOMINAL_CODES.GENERAL_RESERVES, currencyCode: baseCtx.baseCurrency, debitBaseMinor: postDebit ? 0n : absBase, creditBaseMinor: postDebit ? absBase : 0n },
              ],
            });
          }
        }

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId, actorId: input.actorId, eventType: 'create',
          entityType: 'account', entityId: created.id, diffJson: { code: created.code, name: created.name, isBankOrCash: isBank },
        });

        return {
          account: {
            id: created.id,
            code: created.code,
            name: created.name,
            category: created.category,
            currencyCode: created.currencyCode,
            isBankOrCash: created.isBankOrCash,
          },
        };
      },
    });

    return { ...result, replayed };
  });
}

export interface UpdateAccountCommand extends UpdateAccountInput {
  organizationId: string;
  accountId: string;
  actorId?: string;
  actorIsOrgAdmin?: boolean;
  actorPermissions?: Record<string, string[]>;
}

export async function updateAccount(db: TezAccountDb, input: UpdateAccountCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, input.accountId), eq(accounts.organizationId, input.organizationId)))
      .for('update');

    if (!existing) {
      throw new NotFoundError('Account not found');
    }

    assertActorPermission(
      input.actorPermissions,
      input.actorIsOrgAdmin,
      existing.isBankOrCash ? 'bank_accounts' : 'coa_nominals',
      'modify'
    );

    const disablingStatus = input.status === 'inactive' && existing.status !== 'inactive';
    const disablingPayment = existing.isBankOrCash && input.allowPaymentReceipt === false && existing.allowPaymentReceipt;

    if (disablingStatus || disablingPayment) {
      if (existing.isSystemAccount) {
        throw new DomainError('System ledger accounts cannot be deactivated or disabled for payments', 400, 'SYSTEM_ACCOUNT_LOCKED');
      }

      const [linkedUnit] = await tx
        .select({ id: businessUnits.id, code: businessUnits.code })
        .from(businessUnits)
        .where(and(eq(businessUnits.organizationId, input.organizationId), eq(businessUnits.defaultCashAccountId, existing.id), eq(businessUnits.status, 'active')))
        .limit(1);

      if (linkedUnit) {
        throw new DomainError(`Account is assigned as default cashbox for division ${linkedUnit.code}`, 400, 'ACCOUNT_IN_USE_BY_UNIT');
      }

      const [openPdc] = await tx
        .select({ id: postDatedCheques.id })
        .from(postDatedCheques)
        .where(and(eq(postDatedCheques.organizationId, input.organizationId), eq(postDatedCheques.bankAccountId, existing.id), inArray(postDatedCheques.status, ['received', 'presented', 'returned'])))
        .limit(1);

      if (openPdc) {
        throw new DomainError('Account has open post-dated cheques and cannot be disabled', 400, 'ACCOUNT_HAS_OPEN_PDC');
      }
    }

    if (disablingStatus) {
      const balMap = await queryAccountBalancesMapTx(tx, input.organizationId, [existing.id]);
      const balanceMinor = balMap.get(existing.id)?.balanceMinor ?? 0n;

      if (balanceMinor !== 0n) {
        throw new DomainError('Cannot deactivate an account with a non-zero balance', 400, 'ACCOUNT_NON_ZERO_BALANCE');
      }
    }

    const nextBankName = input.bankName === undefined ? existing.bankName : input.bankName;
    const nextBankAccountNo = input.bankAccountNo === undefined ? existing.bankAccountNo : input.bankAccountNo;
    const nextIban = input.iban === undefined ? existing.iban : input.iban;

    const [updated] = await tx.update(accounts).set({
      name: input.name ?? existing.name,
      description: input.description === undefined ? existing.description : input.description,
      allowPaymentReceipt: existing.isBankOrCash ? (input.allowPaymentReceipt ?? existing.allowPaymentReceipt) : false,
      allowOverdraft: existing.isBankOrCash ? (input.allowOverdraft ?? existing.allowOverdraft) : false,
      bankName: existing.isBankOrCash ? nextBankName : null,
      bankAccountNo: existing.isBankOrCash ? nextBankAccountNo : null,
      iban: existing.isBankOrCash ? nextIban : null,
      status: input.status ?? existing.status,
    }).where(and(eq(accounts.id, existing.id), eq(accounts.organizationId, input.organizationId))).returning();

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId, actorId: input.actorId, eventType: 'update',
      entityType: 'account', entityId: existing.id, diffJson: { name: updated?.name, status: updated?.status, allowOverdraft: updated?.allowOverdraft },
    });

    return { account: updated };
  });
}
