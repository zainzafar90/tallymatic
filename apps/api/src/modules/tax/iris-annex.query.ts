import { and, asc, gte, inArray, lte, ne } from 'drizzle-orm';
import {
  fulfillmentNotes,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  supplierBills,
  supplierPayments,
  suppliers,
  warehouses,
  withTenantTx,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { assertIrisAnnexAllowedTx } from './iris-annex-guard.js';

export const HS_CODE_MISSING = 'MISSING';

const POSTED_DOC_STATUSES =['approved', 'partially_fulfilled', 'fulfilled', 'partially_paid', 'paid'] as const;
const FORMULA_PREFIX_RE = /^[\t\r\n ]*[=+\-@]|^[\t\r]/;

function escapeCsv(val: string | number | boolean | null): string {
  const raw = val === null ? '' : String(val);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;

  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }

  return safe;
}

export function rowsToCsv<T extends Record<string, string | number | boolean | null>>(rows: T[]): string {
  if (rows.length === 0) {
    return '';
  }

  const headers = Object.keys(rows[0] ?? {});
  const body = rows.map((row) => headers.map((h) => escapeCsv(row[h] ?? null)).join(','));

  return [headers.join(','), ...body].join('\n');
}

export async function queryIrisAnnexH1Tx(tx: TezAccountTx, opts?: { fromDate?: string; toDate?: string }) {
  await assertIrisAnnexAllowedTx(tx, 'H1', opts);

  const invFilters = [
    inArray(salesInvoices.docType, ['SI', 'SC']),
    inArray(salesInvoices.status, [...POSTED_DOC_STATUSES]),
    ne(salesInvoices.origin, 'opening_balance'),
  ];

  if (opts?.fromDate) {
    invFilters.push(gte(salesInvoices.invoiceDate, opts.fromDate));
  }

  if (opts?.toDate) {
    invFilters.push(lte(salesInvoices.invoiceDate, opts.toDate));
  }

  const [prodRows, invRows, lineRows, lotRows, whRows, voidNotes, voidBills] = await Promise.all([
    tx.select().from(products).orderBy(asc(products.code)),
    tx.select().from(salesInvoices).where(and(...invFilters)),
    tx.select().from(salesInvoiceLines),
    tx.select().from(stockLots),
    tx.select({ id: warehouses.id, warehouseType: warehouses.warehouseType }).from(warehouses),
    tx.select({ id: fulfillmentNotes.id }).from(fulfillmentNotes).where(inArray(fulfillmentNotes.status, ['voided'])),
    tx.select({ id: supplierBills.id }).from(supplierBills).where(inArray(supplierBills.status, ['voided'])),
  ]);
  const voided = new Set([...voidNotes, ...voidBills].map(row => row.id));
  const invSignById = new Map(invRows.map((i) => [i.id, i.docType === 'SC' ? -1 : 1]));
  const quarantineWhIds = new Set(whRows.filter((w) => w.warehouseType === 'quarantine_claim').map((w) => w.id));
  const salesByProd = new Map<string, { qty: number; taxable: bigint; tax: bigint }>();

  for (const line of lineRows) {
    const sign = invSignById.get(line.invoiceId);

    if (sign === undefined) {
      continue;
    }

    const prev = salesByProd.get(line.productId) ?? { qty: 0, taxable: 0n, tax: 0n };
    const signBig = BigInt(sign);

    salesByProd.set(line.productId, {
      qty: prev.qty + sign * Number(line.qtyBase),
      taxable: prev.taxable + signBig * (line.lineTotalMinor - line.taxMinor),
      tax: prev.tax + signBig * line.taxMinor,
    });
  }

  const lotsByProd = new Map<string, { receivedQty: number; remainingQty: number }>();

  for (const lot of lotRows) {
    const prev = lotsByProd.get(lot.productId) ?? { receivedQty: 0, remainingQty: 0 };
    const isPurchase = (lot.sourceDocType === 'VI' || lot.sourceDocType === 'GRN') && !voided.has(lot.sourceDocId ?? '');
    const inFrom = !opts?.fromDate || lot.receivedDate >= opts.fromDate;
    const inTo = !opts?.toDate || lot.receivedDate <= opts.toDate;
    const addPurchased = isPurchase && inFrom && inTo ? Number(lot.qtyReceivedBase) : 0;
    const addClosing = quarantineWhIds.has(lot.warehouseId) ? 0 : Number(lot.qtyRemainingBase);

    lotsByProd.set(lot.productId, {
      receivedQty: prev.receivedQty + addPurchased,
      remainingQty: prev.remainingQty + addClosing,
    });
  }

  return prodRows.map((p) => {
    const sold = salesByProd.get(p.id) ?? { qty: 0, taxable: 0n, tax: 0n };
    const stock = lotsByProd.get(p.id) ?? { receivedQty: 0, remainingQty: 0 };

    return {
      hsCode: p.hsCode ?? HS_CODE_MISSING,
      productCode: p.code,
      productName: p.name,
      purchasedQty: Number(stock.receivedQty.toFixed(4)),
      soldQty: Number(sold.qty.toFixed(4)),
      closingQty: Number(stock.remainingQty.toFixed(4)),
      soldTaxableValue: minorToNumber(sold.taxable),
      outputSalesTax: minorToNumber(sold.tax),
    };
  });
}

export async function getIrisAnnexH1(
  db: TezAccountDb,
  organizationId: string,
  opts?: { fromDate?: string; toDate?: string }
) {
  return withTenantTx(db, organizationId, (tx) => queryIrisAnnexH1Tx(tx, opts), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
}

export async function queryIrisAnnexJTx(tx: TezAccountTx, opts?: { fromDate?: string; toDate?: string }) {
  await assertIrisAnnexAllowedTx(tx, 'J', opts);

  const billFilters = [
    inArray(supplierBills.docType, ['VI', 'VC']),
    inArray(supplierBills.status, [...POSTED_DOC_STATUSES]),
    ne(supplierBills.origin, 'opening_balance'),
  ];
  const payFilters = [];

  if (opts?.fromDate) {
    billFilters.push(gte(supplierBills.billDate, opts.fromDate));
    payFilters.push(gte(supplierPayments.paymentDate, opts.fromDate));
  }

  if (opts?.toDate) {
    billFilters.push(lte(supplierBills.billDate, opts.toDate));
    payFilters.push(lte(supplierPayments.paymentDate, opts.toDate));
  }

  const [supRows, billRows, payRows] = await Promise.all([
    tx.select().from(suppliers).orderBy(asc(suppliers.accountNumber)),
    tx.select().from(supplierBills).where(and(...billFilters)),
    payFilters.length > 0
      ? tx.select().from(supplierPayments).where(and(...payFilters))
      : tx.select().from(supplierPayments),
  ]);
  const agg = new Map<string, { bills: number; sub: bigint; gst: bigint; wht: bigint }>();

  for (const b of billRows) {
    const prev = agg.get(b.supplierId) ?? { bills: 0, sub: 0n, gst: 0n, wht: 0n };
    const sign = b.docType === 'VC' ? -1n : 1n;

    agg.set(b.supplierId, {
      bills: b.docType === 'VI' ? prev.bills + 1 : prev.bills,
      sub: prev.sub + sign * b.subtotalMinor,
      gst: prev.gst + sign * b.taxMinor,
      wht: prev.wht,
    });
  }

  for (const p of payRows) {
    const prev = agg.get(p.supplierId) ?? { bills: 0, sub: 0n, gst: 0n, wht: 0n };

    agg.set(p.supplierId, { ...prev, wht: prev.wht + p.whtAmountMinor });
  }

  return supRows.map((s) => {
    const row = agg.get(s.id) ?? { bills: 0, sub: 0n, gst: 0n, wht: 0n };

    return {
      supplierCode: s.accountNumber,
      supplierName: s.businessName,
      ntn: s.ntn ?? 'UNREGISTERED',
      filerStatus: s.isTaxFiler ? 'Filer' : 'Non-Filer',
      billCount: row.bills,
      taxablePurchases: minorToNumber(row.sub),
      inputSalesTax: minorToNumber(row.gst),
      whtWithheld: minorToNumber(row.wht),
    };
  });
}

export async function getIrisAnnexJ(
  db: TezAccountDb,
  organizationId: string,
  opts?: { fromDate?: string; toDate?: string }
) {
  return withTenantTx(db, organizationId, (tx) => queryIrisAnnexJTx(tx, opts), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
}
