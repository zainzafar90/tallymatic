import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { computeSalesCommission } from '@tallymatic/accounting-core';
import {
  auditLogs,
  commissionPayouts,
  employees,
  organizations,
  salesInvoices,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import {
  minorToNumber,
  type AccrueCommissionInput,
  type CommissionTaxBasis,
} from '@tallymatic/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export { paySalesCommission } from './commission-payout.service.js';

const POSTED_SI_STATUSES = ['approved', 'partially_fulfilled', 'fulfilled', 'partially_paid', 'paid'] as const;

export async function accrueSalesCommission(
  db: TallymaticDb,
  input: AccrueCommissionInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/workforce/commissions/accrue',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        if (payload.periodEnd < payload.periodStart) {
          throw new DomainError('periodEnd cannot precede periodStart', 400, 'INVALID_DATE_RANGE');
        }

        /* Lock employee row to prevent overlapping accruals */
        const [emp] = await tx
          .select()
          .from(employees)
          .where(and(eq(employees.id, payload.employeeId), eq(employees.organizationId, organizationId)))
          .for('update');

        if (!emp || !emp.commissionEligible) {
          throw new DomainError('Commission-eligible employee not found', 400, 'EMPLOYEE_NOT_ELIGIBLE');
        }

        const [overlap] = await tx
          .select({ id: commissionPayouts.id })
          .from(commissionPayouts)
          .where(
            and(
              eq(commissionPayouts.organizationId, organizationId),
              eq(commissionPayouts.employeeId, emp.id),
              lte(commissionPayouts.periodStart, payload.periodEnd),
              gte(commissionPayouts.periodEnd, payload.periodStart)
            )
          )
          .limit(1);

        if (overlap) {
          throw new StateConflictError(
            'A commission accrual already exists for an overlapping date range',
            'COMMISSION_PERIOD_OVERLAP'
          );
        }

        const [defaults, [org], invRows] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select({ commissionTaxBasis: organizations.commissionTaxBasis }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
          tx
            .select()
            .from(salesInvoices)
            .where(
              and(
                eq(salesInvoices.organizationId, organizationId),
                eq(salesInvoices.salespersonId, payload.employeeId),
                inArray(salesInvoices.docType, ['SI', 'SC']),
                inArray(salesInvoices.status, [...POSTED_SI_STATUSES]),
                gte(salesInvoices.invoiceDate, payload.periodStart),
                lte(salesInvoices.invoiceDate, payload.periodEnd)
              )
            ),
        ]);

        const taxBasis = (org?.commissionTaxBasis ?? 'ex_tax') as CommissionTaxBasis;
        let subtotalMinor = 0n;
        let discountMinor = 0n;
        let taxMinor = 0n;

        for (const inv of invRows) {
          const sign = inv.docType === 'SC' ? -1n : 1n;
          const netAfterCredit = inv.totalMinor > inv.creditedMinor ? inv.totalMinor - inv.creditedMinor : 0n;

          if (inv.docType === 'SI' && inv.totalMinor > 0n && inv.creditedMinor > 0n) {
            subtotalMinor += (inv.subtotalMinor * netAfterCredit) / inv.totalMinor;
            discountMinor += (inv.discountMinor * netAfterCredit) / inv.totalMinor;
            taxMinor += (inv.taxMinor * netAfterCredit) / inv.totalMinor;
          } else {
            subtotalMinor += sign * inv.subtotalMinor;
            discountMinor += sign * inv.discountMinor;
            taxMinor += sign * inv.taxMinor;
          }
        }

        const calc = computeSalesCommission({
          subtotalMinor,
          discountMinor,
          taxMinor,
          taxBasis,
          commissionRateBps: emp.commissionRateBps,
        });

        if (calc.commissionMinor <= 0n) {
          throw new DomainError('No commissionable sales found in this period', 400, 'ZERO_COMMISSION');
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'JN');
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'JN',
          voucherNo,
          entryDate: payload.accrualDate,
          reference: `${emp.code}:${payload.periodStart}`,
          memo: payload.notes ?? `Sales commission accrual for ${emp.name}`,
          sourceEntityType: 'commission_payout',
          lines: [
            { accountCode: NOMINAL_CODES.SALES_COMMISSIONS_EXPENSE, description: `${voucherNo} commission ${emp.name}`, debitBaseMinor: calc.commissionMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, partyType: 'employee', partyId: emp.id },
            { accountCode: NOMINAL_CODES.COMMISSIONS_PAYABLE, description: `${voucherNo} payable ${emp.name}`, debitBaseMinor: 0n, creditBaseMinor: calc.commissionMinor, businessUnitId: payload.businessUnitId, partyType: 'employee', partyId: emp.id },
          ],
        });

        const [payout] = await tx
          .insert(commissionPayouts)
          .values({
            organizationId,
            employeeId: emp.id,
            voucherNo,
            periodStart: payload.periodStart,
            periodEnd: payload.periodEnd,
            salesBasisMinor: calc.basisMinor,
            commissionRateBps: emp.commissionRateBps,
            commissionMinor: calc.commissionMinor,
            taxBasis,
            status: 'accrued',
            accrualJournalEntryId: journal.id,
            notes: payload.notes ?? null,
            createdBy: actorId,
          })
          .returning();

        if (!payout) {
          throw new DomainError('Failed to save commission accrual', 500, 'COMMISSION_ACCRUAL_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'commission_payout',
          entityId: payout.id,
          diffJson: { voucherNo, employee: emp.code, commissionMinor: calc.commissionMinor.toString() },
        });

        return {
          id: payout.id,
          voucherNo,
          accrualJournalEntryId: journal.id,
          salesBasis: minorToNumber(calc.basisMinor),
          commission: minorToNumber(calc.commissionMinor),
          status: payout.status,
        };
      },
    });

    return { payout: result, replayed };
  });
}
