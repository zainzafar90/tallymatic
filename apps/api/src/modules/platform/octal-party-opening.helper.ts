import { and, asc, eq } from 'drizzle-orm';
import {
  businessUnits,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  supplierBills,
  suppliers,
  type TallymaticTx,
} from '@tallymatic/db';
import { DomainError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { sanitizeMoneyCsv } from './csv-parser.helper.js';
import type { ImportRowError } from './octal-opening-importer.helper.js';

interface ValidPartyObRow {
  partyId: string;
  partyCode: string;
  partyName: string;
  unitId: string;
  amountMinor: bigint;
  dueDate: string;
}

export async function importPartyOpeningBalancesTx(
  tx: TallymaticTx,
  params: {
    organizationId: string; branchId: string; actorId?: string;
    entryDate: string; dryRun: boolean; side: 'customer' | 'supplier';
    parsed: Array<Record<string, string>>;
  }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  const [unitRows, custRows, supRows, existingInvObs, existingBillObs] = await Promise.all([
    tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
    params.side === 'customer' ? tx.select().from(customers).where(eq(customers.organizationId, params.organizationId)) : Promise.resolve([]),
    params.side === 'supplier' ? tx.select().from(suppliers).where(eq(suppliers.organizationId, params.organizationId)) : Promise.resolve([]),
    params.side === 'customer'
      ? tx.select({ partyId: salesInvoices.customerId, date: salesInvoices.invoiceDate }).from(salesInvoices)
          .where(and(eq(salesInvoices.organizationId, params.organizationId), eq(salesInvoices.reference, 'OPENING-BALANCE')))
      : Promise.resolve([]),
    params.side === 'supplier'
      ? tx.select({ partyId: supplierBills.supplierId, date: supplierBills.billDate }).from(supplierBills)
          .where(and(eq(supplierBills.organizationId, params.organizationId), eq(supplierBills.billDate, params.entryDate)))
      : Promise.resolve([]),
  ]);
  const defaultUnit = unitRows[0];
  const unitByCode = new Map(unitRows.map((u) => [u.code.toUpperCase(), u.id]));
  const custByCode = new Map(custRows.map((c) => [c.accountNumber.toUpperCase(), c]));
  const supByCode = new Map(supRows.map((s) => [s.accountNumber.toUpperCase(), s]));
  const existingKeys = new Set(
    [...existingInvObs, ...existingBillObs].map((r) => `${r.partyId}::${r.date}`)
  );
  const seenBatchKeys = new Set<string>();
  const validRows: ValidPartyObRow[] = [];
  const errors: ImportRowError[] = [];

  /* Phase 1: Validate entire batch atomically before writing any AR/AP or GL */
  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};

    if (r.__overflowcols) {
      errors.push({ row: i + 2, reason: 'Row has extra unquoted comma columns; quote amounts containing commas' });
      continue;
    }

    const code = (r.accountnumber || r.accountno || r.code || '').toUpperCase().trim();
    const amountMinor = sanitizeMoneyCsv(r.amount ?? r.balance ?? r.openingbalance);
    const unitId = (r.divisioncode ? unitByCode.get(r.divisioncode.toUpperCase()) : undefined) ?? defaultUnit?.id;

    if (!code || amountMinor === null || amountMinor <= 0n || !unitId) {
      errors.push({ row: i + 2, reason: 'Requires existing accountNumber/code, positive amount, and active division' });
      continue;
    }

    const dueDate = r.duedate && /^\d{4}-\d{2}-\d{2}$/.test(r.duedate) ? r.duedate : params.entryDate;
    const party = params.side === 'customer' ? custByCode.get(code) : supByCode.get(code);

    if (!party) {
      errors.push({ row: i + 2, reason: `${params.side === 'customer' ? 'Customer' : 'Supplier'} ${code} not found` });
      continue;
    }

    const dupKey = `${party.id}::${params.entryDate}`;

    if (seenBatchKeys.has(dupKey) || existingKeys.has(dupKey)) {
      errors.push({ row: i + 2, reason: `Opening balance already exists for ${code} on ${params.entryDate}` });
      continue;
    }

    seenBatchKeys.add(dupKey);
    validRows.push({ partyId: party.id, partyCode: party.accountNumber, partyName: party.businessName, unitId, amountMinor, dueDate });
  }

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
    if (params.side === 'customer') {
      const docNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'SI', params.entryDate);
      const je = await postJournalInTx(tx, {
        organizationId: params.organizationId, branchId: params.branchId, actorId: params.actorId,
        voucherType: 'JN', entryDate: params.entryDate, reference: docNo,
        memo: `Customer Opening Balance — ${row.partyName}`,
        lines: [
          { accountCode: NOMINAL_CODES.DEBTORS, description: `Opening AR ${row.partyCode}`, debitBaseMinor: row.amountMinor, creditBaseMinor: 0n, partyType: 'customer', partyId: row.partyId, businessUnitId: row.unitId },
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Balance Equity Offset', debitBaseMinor: 0n, creditBaseMinor: row.amountMinor, businessUnitId: row.unitId },
        ],
      });
      const [inv] = await tx.insert(salesInvoices).values({
        organizationId: params.organizationId, branchId: params.branchId, docType: 'SI', invoiceNumber: docNo,
        customerId: row.partyId, invoiceDate: params.entryDate, dueDate: row.dueDate, reference: 'OPENING-BALANCE',
        subtotalMinor: row.amountMinor, discountMinor: 0n, taxMinor: 0n, totalMinor: row.amountMinor,
        paidMinor: 0n, balanceDueMinor: row.amountMinor, status: 'approved', journalEntryId: je.id,
      }).returning({ id: salesInvoices.id });

      if (inv) {
        await tx.insert(invoiceUnitSlices).values({
          organizationId: params.organizationId, documentType: 'SI', documentId: inv.id, businessUnitId: row.unitId,
          originalAmountMinor: row.amountMinor, paidAmountMinor: 0n, creditedAmountMinor: 0n, remainingAmountMinor: row.amountMinor,
        });
      }
    } else {
      const docNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'VI', params.entryDate);
      const je = await postJournalInTx(tx, {
        organizationId: params.organizationId, branchId: params.branchId, actorId: params.actorId,
        voucherType: 'JN', entryDate: params.entryDate, reference: docNo,
        memo: `Supplier Opening Balance — ${row.partyName}`,
        lines: [
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Balance Equity Offset', debitBaseMinor: row.amountMinor, creditBaseMinor: 0n, businessUnitId: row.unitId },
          { accountCode: NOMINAL_CODES.TRADE_CREDITORS, description: `Opening AP ${row.partyCode}`, debitBaseMinor: 0n, creditBaseMinor: row.amountMinor, partyType: 'supplier', partyId: row.partyId, businessUnitId: row.unitId },
        ],
      });
      const [bill] = await tx.insert(supplierBills).values({
        organizationId: params.organizationId, branchId: params.branchId, docType: 'VI', billNumber: docNo,
        supplierId: row.partyId, billDate: params.entryDate, dueDate: row.dueDate,
        subtotalMinor: row.amountMinor, taxMinor: 0n, totalMinor: row.amountMinor,
        paidMinor: 0n, balanceDueMinor: row.amountMinor, status: 'approved', journalEntryId: je.id,
      }).returning({ id: supplierBills.id });

      if (bill) {
        await tx.insert(invoiceUnitSlices).values({
          organizationId: params.organizationId, documentType: 'VI', documentId: bill.id, businessUnitId: row.unitId,
          originalAmountMinor: row.amountMinor, paidAmountMinor: 0n, creditedAmountMinor: 0n, remainingAmountMinor: row.amountMinor,
        });
      }
    }
  }

  return { importedRows: validRows.length, skippedRows: 0, errors: [] };
}
