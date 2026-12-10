import { and, eq } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  taxRates,
  taxRegions,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { pctToBps, type CreateTaxRateInput, type RemitWhtPaymentInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export { enqueueFiscalInvoiceOutbox } from './fiscal-outbox.service.js';

const TAX_ACCOUNT_BY_TYPE: Record<CreateTaxRateInput['taxType'], string> = {
  GST: NOMINAL_CODES.GST_CONTROL,
  ADT: NOMINAL_CODES.ADT_CONTROL,
  FED: NOMINAL_CODES.FED_CONTROL,
  WHT: NOMINAL_CODES.WHT_DEDUCTIONS,
};

export async function createTaxRate(
  db: TezAccountDb,
  input: CreateTaxRateInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/tax/rates',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        let regionId: string | null = null;

        if (payload.regionCode) {
          const code = payload.regionCode.toUpperCase();
          const [existing] = await tx
            .select()
            .from(taxRegions)
            .where(and(eq(taxRegions.organizationId, organizationId), eq(taxRegions.code, code)))
            .limit(1);

          if (existing) {
            regionId = existing.id;
          } else {
            const [createdRegion] = await tx
              .insert(taxRegions)
              .values({ organizationId, code, name: code })
              .returning();

            regionId = createdRegion?.id ?? null;
          }
        }

        const [acct] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, TAX_ACCOUNT_BY_TYPE[payload.taxType])))
          .limit(1);

        const [rate] = await tx
          .insert(taxRates)
          .values({
            organizationId,
            taxType: payload.taxType,
            regionId,
            code: payload.code.toUpperCase(),
            name: payload.name,
            rateBps: pctToBps(payload.ratePct),
            additionalRateBps: pctToBps(payload.additionalRatePct),
            appliesToNonFiler: payload.appliesToNonFiler,
            accountId: acct?.id ?? null,
            printLabel: payload.printLabel ?? payload.code.toUpperCase(),
          })
          .returning();

        if (!rate) {
          throw new DomainError('Failed to create tax rate', 500, 'TAX_RATE_CREATE_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'create',
          entityType: 'tax_rate',
          entityId: rate.id,
          diffJson: { taxType: rate.taxType, code: rate.code, rateBps: rate.rateBps },
        });

        return { id: rate.id, code: rate.code, taxType: rate.taxType, ratePct: rate.rateBps / 100 };
      },
    });

    return { rate: result, replayed };
  });
}

export async function remitWhtToFbr(
  db: TezAccountDb,
  input: RemitWhtPaymentInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/tax/wht-payments',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'WHT payment');

        if (amountMinor <= 0n) {
          throw new DomainError('WHT remittance amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const [bankAcct] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.bankAccountCode)))
          .limit(1);

        if (!bankAcct || !bankAcct.isBankOrCash || bankAcct.status !== 'active' || !bankAcct.allowPaymentReceipt) {
          throw new DomainError(`Invalid bank nominal ${payload.bankAccountCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'EP');
        const settledIso = `${payload.paymentDate}T00:00:00.000Z`;
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'EP',
          voucherNo,
          entryDate: payload.paymentDate,
          reference: payload.cprNumber,
          memo: payload.notes ?? `FBR WHT Remittance (${payload.taxPeriod}) CPR ${payload.cprNumber}`,
          lines: [
            {
              accountCode: NOMINAL_CODES.WHT_DEDUCTIONS,
              description: `FBR WHT remittance ${payload.taxPeriod} CPR ${payload.cprNumber}`,
              debitBaseMinor: amountMinor,
              creditBaseMinor: 0n,
              businessUnitId: payload.businessUnitId,
              cashSettledAt: settledIso,
            },
            {
              accountCode: bankAcct.code,
              description: `FBR WHT payment CPR ${payload.cprNumber}`,
              debitBaseMinor: 0n,
              creditBaseMinor: amountMinor,
              businessUnitId: payload.businessUnitId,
              cashSettledAt: settledIso,
            },
          ],
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'wht_remittance',
          entityId: journal.id,
          diffJson: { voucherNo, cprNumber: payload.cprNumber, taxPeriod: payload.taxPeriod, amountMinor: amountMinor.toString() },
        });

        return { id: journal.id, voucherNo, cprNumber: payload.cprNumber, amountMinor: amountMinor.toString() };
      },
    });

    return { payment: result, replayed };
  });
}
