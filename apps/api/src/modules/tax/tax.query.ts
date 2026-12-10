import { asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  fiscalOutboxEvents,
  journalEntries,
  journalLines,
  organizations,
  taxRates,
  taxRegions,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export async function getTaxOverview(db: TezAccountDb, organizationId: string, actor?: CostActorContext) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], regionRows, rateRows, outboxRows, acctRows, entryRows, lineRows, hideCost] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(taxRegions).orderBy(asc(taxRegions.code)),
        tx.select().from(taxRates).orderBy(asc(taxRates.taxType), asc(taxRates.code)),
        tx.select().from(fiscalOutboxEvents).orderBy(desc(fiscalOutboxEvents.createdAt)).limit(50),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select({ id: journalEntries.id }).from(journalEntries).where(inArray(journalEntries.status, ['posted', 'reversed'])),
        tx.select().from(journalLines),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);

      const activeIds = new Set(entryRows.map((e) => e.id));
      const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
      let outputGstMinor = 0n;
      let inputGstMinor = 0n;
      let adtPayableMinor = 0n;
      let fedPayableMinor = 0n;
      let whtPayableMinor = 0n;
      let customerWhtMinor = 0n;

      for (const line of lineRows) {
        if (!activeIds.has(line.journalEntryId)) {
          continue;
        }

        const code = codeById.get(line.accountId);

        if (code === NOMINAL_CODES.GST_CONTROL) {
          outputGstMinor += line.creditBaseMinor;
          inputGstMinor += line.debitBaseMinor;
        } else if (code === NOMINAL_CODES.ADT_CONTROL) {
          adtPayableMinor += line.creditBaseMinor - line.debitBaseMinor;
        } else if (code === NOMINAL_CODES.FED_CONTROL) {
          fedPayableMinor += line.creditBaseMinor - line.debitBaseMinor;
        } else if (code === NOMINAL_CODES.WHT_DEDUCTIONS) {
          whtPayableMinor += line.creditBaseMinor - line.debitBaseMinor;
        } else if (code === NOMINAL_CODES.CUSTOMER_WHT) {
          customerWhtMinor += line.debitBaseMinor - line.creditBaseMinor;
        }
      }

      const netGstPayableMinor = outputGstMinor - inputGstMinor;

      return {
        today: todayIsoDate(),
        organization: {
          ntn: org?.ntn ?? null,
          stn: org?.stn ?? null,
          fiscalMode: org?.fiscalMode ?? 'off',
        },
        summary: {
          outputGst: minorToNumber(outputGstMinor),
          inputGst: hideCost ? 0 : minorToNumber(inputGstMinor),
          netGstPayable: hideCost ? 0 : minorToNumber(netGstPayableMinor),
          adtPayable: minorToNumber(adtPayableMinor),
          fedPayable: minorToNumber(fedPayableMinor),
          whtPayable: hideCost ? 0 : minorToNumber(whtPayableMinor),
          whtPayableMinor: hideCost ? '0' : whtPayableMinor.toString(),
          customerWhtReceivable: minorToNumber(customerWhtMinor),
        },
        regions: regionRows.map((r) => ({ id: r.id, code: r.code, name: r.name })),
        rates: rateRows.map((r) => ({
          id: r.id,
          taxType: r.taxType,
          code: r.code,
          name: r.name,
          ratePct: r.rateBps / 100,
          additionalRatePct: r.additionalRateBps / 100,
          appliesToNonFiler: r.appliesToNonFiler,
          printLabel: r.printLabel,
          status: r.status,
        })),
        outboxEvents: outboxRows.map((ev) => ({
          id: ev.id,
          invoiceId: ev.invoiceId,
          fiscalMode: ev.fiscalMode,
          status: ev.status,
          fbrInvoiceNo: ev.fbrInvoiceNo,
          errorMessage: ev.errorMessage,
          createdAt: ev.createdAt.toISOString(),
        })),
        bankAccounts: acctRows
          .filter((a) => a.isBankOrCash && a.status === 'active' && a.allowPaymentReceipt)
          .map((a) => ({ id: a.id, code: a.code, name: a.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
