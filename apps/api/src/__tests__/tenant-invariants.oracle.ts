import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import {
  accounts, claims, costLayerConsumptions, fixedAssets, fulfillmentNotes, fxRevaluations,
  inventoryCostLayers, invoiceUnitSlices, journalEntries,
  journalLines, organizations, salesInvoices, salesReceipts, supplierBills,
  supplierPayments, warehouses, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { mulQtyMinor } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertApSubledgerInvariants, assertArSubledgerInvariants } from './tenant-invariants-subledger.oracle.js';

function assertEq(actual: bigint, expected: bigint, message: string): void {
  if (actual !== expected) {
    throw new Error(`Invariant failed [${message}]: expected ${expected.toString()}, got ${actual.toString()}`);
  }
}

export async function assertTenantInvariants(
  db: TezAccountDb,
  organizationId: string,
  stage = 'check'
): Promise<void> {
  await withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], acctRows, entryRows, lineRows, billRows, sliceRows, payRows, invRows, rcpRows, layerRows, assetRows, fxrRows, quarantineRows, credits] =
        await Promise.all([
          tx.select({ id: organizations.id, baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
          tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
          tx.select().from(journalEntries).where(and(eq(journalEntries.organizationId, organizationId), inArray(journalEntries.status, ['posted', 'reversed']))),
          tx.select().from(journalLines).where(eq(journalLines.organizationId, organizationId)),
          tx.select().from(supplierBills).where(and(eq(supplierBills.organizationId, organizationId), ne(supplierBills.status, 'voided'))),
          tx.select().from(invoiceUnitSlices).where(eq(invoiceUnitSlices.organizationId, organizationId)),
          tx.select().from(supplierPayments).where(and(eq(supplierPayments.organizationId, organizationId), ne(supplierPayments.status, 'voided'))),
          tx.select().from(salesInvoices).where(and(eq(salesInvoices.organizationId, organizationId), ne(salesInvoices.status, 'voided'))),
          tx.select().from(salesReceipts).where(and(eq(salesReceipts.organizationId, organizationId), ne(salesReceipts.status, 'voided'))),
          tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.organizationId, organizationId)),
          tx.select().from(fixedAssets).where(eq(fixedAssets.organizationId, organizationId)),
          tx.select({ jeId: fxRevaluations.journalEntryId, revId: fxRevaluations.reversalJournalEntryId }).from(fxRevaluations).where(and(eq(fxRevaluations.organizationId, organizationId), isNotNull(fxRevaluations.reversalJournalEntryId))),
          tx.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.warehouseType, 'quarantine_claim'))),
          tx.select({ amount: claims.customerCreditLeftoverMinor }).from(claims)
            .where(and(eq(claims.organizationId, organizationId), eq(claims.direction, 'customer_claim'), ne(claims.claimStatus, 'rejected'))),
        ]);

      if (!org) {
        throw new Error(`Invariant failed [${stage}]: organization ${organizationId} not found`);
      }

      const baseCcy = org.baseCurrency.toUpperCase();
      const acctById = new Map(acctRows.map((a) => [a.id, a]));
      const acctByCode = new Map(acctRows.map((a) => [a.code, a]));
      const entryById = new Map(entryRows.map((e) => [e.id, e]));
      const pairedFxrIds = new Set<string>(fxrRows.flatMap((r) => [r.jeId, r.revId].filter((id): id is string => Boolean(id))));
      const jeBalance = new Map<string, bigint>();
      const branchNet = new Map<string, bigint>();
      const glByAcct = new Map<string, bigint>();
      const permGlByAcct = new Map<string, bigint>();
      const permGlTxnByAcct = new Map<string, bigint>();
      const glByBranchAcct = new Map<string, bigint>();
      const glApBaseByParty = new Map<string, bigint>();
      const glApFxrByParty = new Map<string, bigint>();
      const glApTxnByPartyCcy = new Map<string, bigint>();
      const apAcctId = acctByCode.get(NOMINAL_CODES.TRADE_CREDITORS)?.id;
      let globalDr = 0n;
      let globalCr = 0n;

      for (const l of lineRows) {
        const je = entryById.get(l.journalEntryId);

        if (!je) {
          continue;
        }

        const acct = acctById.get(l.accountId);
        const ccy = l.currencyCode.toUpperCase();
        const delta = l.debitBaseMinor - l.creditBaseMinor;
        const deltaTxn = l.debitTxnMinor - l.creditTxnMinor;
        const branchKey = l.branchId ?? je.branchId ?? 'none';

        globalDr += l.debitBaseMinor;
        globalCr += l.creditBaseMinor;
        jeBalance.set(je.id, (jeBalance.get(je.id) ?? 0n) + delta);
        branchNet.set(branchKey, (branchNet.get(branchKey) ?? 0n) + delta);
        glByAcct.set(l.accountId, (glByAcct.get(l.accountId) ?? 0n) + delta);
        glByBranchAcct.set(`${branchKey}::${l.accountId}`, (glByBranchAcct.get(`${branchKey}::${l.accountId}`) ?? 0n) + delta);

        if (!pairedFxrIds.has(je.id)) {
          permGlByAcct.set(l.accountId, (permGlByAcct.get(l.accountId) ?? 0n) + delta);
          permGlTxnByAcct.set(l.accountId, (permGlTxnByAcct.get(l.accountId) ?? 0n) + deltaTxn);
        }

        if (ccy === baseCcy && (Number(l.exchangeRate) !== 1 || l.debitTxnMinor !== l.debitBaseMinor || l.creditTxnMinor !== l.creditBaseMinor)) {
          throw new Error(`Invariant failed [${stage}]: base-currency line ${l.id} has mismatched txn/rate`);
        }

        if (acct?.isBankOrCash && acct.currencyCode.toUpperCase() !== baseCcy && ccy !== acct.currencyCode.toUpperCase()) {
          throw new Error(`Invariant failed [${stage}]: foreign bank ${acct.code} line ${l.id} has currency ${ccy}`);
        }

        if (apAcctId && l.accountId === apAcctId) {
          const pKey = l.partyId ?? 'general';
          const crMinusDr = l.creditBaseMinor - l.debitBaseMinor;

          glApBaseByParty.set(pKey, (glApBaseByParty.get(pKey) ?? 0n) + crMinusDr);

          if (je.voucherType === 'FXR') {
            glApFxrByParty.set(pKey, (glApFxrByParty.get(pKey) ?? 0n) + crMinusDr);
          }

          if (ccy !== baseCcy) {
            const pcKey = `${pKey}::${ccy}`;

            glApTxnByPartyCcy.set(pcKey, (glApTxnByPartyCcy.get(pcKey) ?? 0n) + (l.creditTxnMinor - l.debitTxnMinor));
          }
        }
      }

      assertEq(globalDr, globalCr, `${stage}: global trial balance`);

      for (const [jeId, diff] of jeBalance) {
        assertEq(diff, 0n, `${stage}: journal ${jeId} balanced`);
      }

      for (const [br, diff] of branchNet) {
        assertEq(diff, 0n, `${stage}: branch ${br} trial balance`);
      }

      for (const acct of acctRows) {
        if (acct.isBankOrCash && acct.currencyCode.toUpperCase() !== baseCcy) {
          const pTxn = permGlTxnByAcct.get(acct.id) ?? 0n;
          const pBase = permGlByAcct.get(acct.id) ?? 0n;

          if ((pTxn === 0n && pBase !== 0n) || (pTxn > 0n && pBase <= 0n) || (pTxn < 0n && pBase >= 0n)) {
            throw new Error(`Invariant failed [${stage}]: foreign bank ${acct.code} carrying parity mismatch txn=${pTxn} base=${pBase}`);
          }

          if (!acct.allowOverdraft && (pTxn < 0n || pBase < 0n)) {
            throw new Error(`Invariant failed [${stage}]: non-overdraft foreign bank ${acct.code} negative balance`);
          }
        }
      }

      if (apAcctId) {
        assertApSubledgerInvariants({ stage, baseCcy, billRows, sliceRows, payRows, glApBaseByParty, glApTxnByPartyCcy, glApFxrByParty });
      }

      const debtorsId = acctByCode.get(NOMINAL_CODES.DEBTORS)?.id;
      const custAdvId = acctByCode.get(NOMINAL_CODES.CUSTOMER_ADVANCE)?.id;

      if (debtorsId) {
        assertArSubledgerInvariants({
          stage, invoiceRows: invRows, sliceRows, receiptRows: rcpRows,
          claimCreditMinor: credits.reduce((sum, row) => sum + (row.amount ?? 0n), 0n),
          glDebtorsMinor: glByAcct.get(debtorsId) ?? 0n,
          glCustAdvanceMinor: custAdvId ? -(glByAcct.get(custAdvId) ?? 0n) : 0n,
        });
      }

      const quarantine = new Set(quarantineRows.map(row => row.id));
      const [pending] = await tx.select({ cost: sql<string>`COALESCE(SUM(${costLayerConsumptions.totalCostMinor}), 0)::text` })
        .from(costLayerConsumptions)
        .innerJoin(fulfillmentNotes, eq(fulfillmentNotes.id, costLayerConsumptions.consumerId))
        .where(and(
          eq(costLayerConsumptions.organizationId, organizationId), eq(fulfillmentNotes.organizationId, organizationId),
          eq(costLayerConsumptions.consumerType, 'GDN'), eq(fulfillmentNotes.docType, 'GDN'),
          eq(fulfillmentNotes.status, 'dispatched'), isNull(fulfillmentNotes.linkedInvoiceId),
          isNull(costLayerConsumptions.invoiceLineId), isNull(costLayerConsumptions.journalEntryId)
        ));

      for (const code of [NOMINAL_CODES.STOCK, NOMINAL_CODES.QUARANTINE_STOCK]) {
        const accountId = acctByCode.get(code)?.id;
        const layerTotal = layerRows
          .filter(layer => quarantine.has(layer.warehouseId) === (code === NOMINAL_CODES.QUARANTINE_STOCK))
          .reduce((sum, l) => sum + (l.remainingCostMinor ?? mulQtyMinor(Number(l.qtyRemainingBase), l.unitCostMinor + l.landedCostPerUnitMinor)), 0n);

        const dispatched = code === NOMINAL_CODES.STOCK ? BigInt(pending?.cost ?? '0') : 0n;

        assertEq(accountId ? glByAcct.get(accountId) ?? 0n : 0n, layerTotal + dispatched, `${stage}: Inventory parity ${code}`);
      }

      const expectedFaByBranchAcct = new Map<string, bigint>();
      const touchedFaKeys = new Set<string>();

      for (const fa of assetRows) {
        if (!fa.acquisitionJournalEntryId) {
          continue;
        }

        const br = fa.branchId ?? 'none';

        for (const [acctId, amt] of [[fa.assetAccountId, fa.costMinor], [fa.accumulatedDepAccountId, -fa.accumulatedDepMinor]] as const) {
          if (!acctId) {
            continue;
          }

          const k = `${br}::${acctId}`;

          touchedFaKeys.add(k);

          if (fa.status !== 'disposed') {
            expectedFaByBranchAcct.set(k, (expectedFaByBranchAcct.get(k) ?? 0n) + amt);
          }
        }
      }

      for (const k of touchedFaKeys) {
        assertEq(glByBranchAcct.get(k) ?? 0n, expectedFaByBranchAcct.get(k) ?? 0n, `${stage}: FixedAsset GL ${k}`);
      }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
