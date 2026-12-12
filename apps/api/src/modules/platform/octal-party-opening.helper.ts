import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  businessUnits,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  supplierBills,
  suppliers,
  type TezAccountTx,
} from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import type { ImportRowError } from './octal-opening-importer.helper.js';
import {
  buildPartyOpeningDupKey,
  normalizeOpeningRef,
  validatePartyOpeningRows,
} from './octal-party-opening-validate.helper.js';

export async function importPartyOpeningBalancesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    branchId: string;
    actorId?: string;
    entryDate: string;
    dryRun: boolean;
    side: 'customer' | 'supplier';
    parsed: Array<Record<string, string>>;
  }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${params.organizationId}:party-ob:${params.side}`}, 0))`
  );

  const [unitRows, custRows, supRows, existingInvObs, existingBillObs] = await Promise.all([
    tx.select({ id: businessUnits.id, code: businessUnits.code, isDefault: businessUnits.isDefault })
      .from(businessUnits)
      .where(and(eq(businessUnits.organizationId, params.organizationId), eq(businessUnits.status, 'active')))
      .orderBy(asc(businessUnits.id))
      .for('share'),
    params.side === 'customer'
      ? tx.select().from(customers).where(eq(customers.organizationId, params.organizationId))
      : Promise.resolve([]),
    params.side === 'supplier'
      ? tx.select().from(suppliers).where(eq(suppliers.organizationId, params.organizationId))
      : Promise.resolve([]),
    params.side === 'customer'
      ? tx
          .select({ partyId: salesInvoices.customerId, date: salesInvoices.invoiceDate, ref: salesInvoices.reference })
          .from(salesInvoices)
          .where(
            and(
              eq(salesInvoices.organizationId, params.organizationId),
              eq(salesInvoices.origin, 'opening_balance'),
              ne(salesInvoices.status, 'voided')
            )
          )
      : Promise.resolve([]),
    params.side === 'supplier'
      ? tx
          .select({ partyId: supplierBills.supplierId, date: supplierBills.billDate, ref: supplierBills.reference })
          .from(supplierBills)
          .where(
            and(
              eq(supplierBills.organizationId, params.organizationId),
              eq(supplierBills.origin, 'opening_balance'),
              ne(supplierBills.status, 'voided')
            )
          )
      : Promise.resolve([]),
  ]);
  const unitByCode = new Map(unitRows.map((u) => [u.code.toUpperCase(), u.id]));
  const defaults = unitRows.filter(u => u.isDefault);
  const partyByCode = new Map(
    (params.side === 'customer' ? custRows : supRows).map((p) => [p.accountNumber.toUpperCase(), p])
  );
  const existingKeys = new Set(
    [...existingInvObs, ...existingBillObs].map((r) => buildPartyOpeningDupKey(r.partyId, normalizeOpeningRef(r.ref), r.date))
  );
  const { validRows, errors } = validatePartyOpeningRows({
    side: params.side,
    entryDate: params.entryDate,
    parsed: params.parsed,
    defaultUnitId: defaults.length === 1 ? defaults[0]?.id : undefined,
    unitByCode,
    partyByCode,
    existingKeys,
  });

  if (!params.dryRun && errors.length > 0) {
    throw new DomainError(
      `Party opening balance import rejected: ${errors.length} invalid row(s) (${errors[0]?.reason ?? 'validation failed'})`,
      400,
      'INVALID_PARTY_OPENING_BALANCES'
    );
  }

  if (params.dryRun) {
    return { importedRows: validRows.length, skippedRows: errors.length, errors };
  }

  for (const row of validRows) {
    const docNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'OB', params.entryDate);
    const refValue = row.docRef ?? 'OPENING-BALANCE';
    const jeRef = row.docRef ?? docNo;
    const descSuffix = row.docRef ? ` (${row.docRef})` : '';

    if (params.side === 'customer') {
      const je = await postJournalInTx(tx, {
        organizationId: params.organizationId, branchId: params.branchId, actorId: params.actorId,
        voucherType: 'JN', voucherNo: docNo, entryDate: params.entryDate, reference: jeRef,
        sourceEntityType: 'opening_balance', memo: `Customer Opening Balance — ${row.partyName}${descSuffix}`,
        lines: [
          { accountCode: NOMINAL_CODES.DEBTORS, description: `Opening AR ${row.partyCode}${descSuffix}`, debitBaseMinor: row.amountMinor, creditBaseMinor: 0n, partyType: 'customer', partyId: row.partyId, businessUnitId: row.unitId },
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Balance Equity Offset', debitBaseMinor: 0n, creditBaseMinor: row.amountMinor, businessUnitId: row.unitId },
        ],
      });
      const [inv] = await tx.insert(salesInvoices).values({
        organizationId: params.organizationId, branchId: params.branchId, docType: 'SI', origin: 'opening_balance',
        invoiceNumber: docNo, customerId: row.partyId, invoiceDate: row.docDate, dueDate: row.dueDate,
        reference: refValue, subtotalMinor: row.amountMinor, discountMinor: 0n, taxMinor: 0n,
        totalMinor: row.amountMinor, paidMinor: 0n, balanceDueMinor: row.amountMinor, status: 'approved', journalEntryId: je.id,
      }).returning({ id: salesInvoices.id });

      if (inv) {
        await tx.insert(invoiceUnitSlices).values({
          organizationId: params.organizationId, documentType: 'SI', documentId: inv.id, businessUnitId: row.unitId,
          originalTxnMinor: row.amountMinor, creditedTxnMinor: 0n, paidTxnMinor: 0n, remainingTxnMinor: row.amountMinor,
          originalAmountMinor: row.amountMinor, paidAmountMinor: 0n, creditedAmountMinor: 0n, remainingAmountMinor: row.amountMinor,
        });
      }
    } else {
      const je = await postJournalInTx(tx, {
        organizationId: params.organizationId, branchId: params.branchId, actorId: params.actorId,
        voucherType: 'JN', voucherNo: docNo, entryDate: params.entryDate, reference: jeRef,
        sourceEntityType: 'opening_balance', memo: `Supplier Opening Balance — ${row.partyName}${descSuffix}`,
        lines: [
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Balance Equity Offset', debitBaseMinor: row.amountMinor, creditBaseMinor: 0n, businessUnitId: row.unitId },
          { accountCode: NOMINAL_CODES.TRADE_CREDITORS, description: `Opening AP ${row.partyCode}${descSuffix}`, debitBaseMinor: 0n, creditBaseMinor: row.amountMinor, partyType: 'supplier', partyId: row.partyId, businessUnitId: row.unitId },
        ],
      });
      const [bill] = await tx.insert(supplierBills).values({
        organizationId: params.organizationId, branchId: params.branchId, docType: 'VI', origin: 'opening_balance',
        billNumber: docNo, supplierId: row.partyId, billDate: row.docDate, dueDate: row.dueDate, reference: refValue,
        subtotalTxnMinor: row.amountMinor, taxTxnMinor: 0n, totalTxnMinor: row.amountMinor, paidTxnMinor: 0n, balanceDueTxnMinor: row.amountMinor,
        subtotalMinor: row.amountMinor, taxMinor: 0n, totalMinor: row.amountMinor, paidMinor: 0n, balanceDueMinor: row.amountMinor,
        status: 'approved', journalEntryId: je.id,
      }).returning({ id: supplierBills.id });

      if (bill) {
        await tx.insert(invoiceUnitSlices).values({
          organizationId: params.organizationId, documentType: 'VI', documentId: bill.id, businessUnitId: row.unitId,
          originalTxnMinor: row.amountMinor, creditedTxnMinor: 0n, paidTxnMinor: 0n, remainingTxnMinor: row.amountMinor,
          originalAmountMinor: row.amountMinor, paidAmountMinor: 0n, creditedAmountMinor: 0n, remainingAmountMinor: row.amountMinor,
        });
      }
    }
  }

  return { importedRows: validRows.length, skippedRows: 0, errors: [] };
}
