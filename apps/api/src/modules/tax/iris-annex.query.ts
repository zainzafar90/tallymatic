import { and, asc, eq, type SQL } from 'drizzle-orm';
import {
  products,
  salesInvoiceLines,
  suppliers,
  warehouses,
  withTenantTx,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { reconstructHistoricalLayersTx } from '../reports/historical-stock.helper.js';
import { queryPurchasedQuantitiesTx, queryTaxDocumentsTx } from './tax-documents.query.js';
import { queryWithholdingTx } from './withholding.query.js';
import { assertIrisAnnexAllowedTx } from './iris-annex-guard.js';

export const HS_CODE_MISSING = 'MISSING';

const FORMULA_PREFIX_RE = /^[\t\r\n ]*[=+\-@]|^[\t\r]/;

function escapeCsv(val: string | number | boolean | null): string {
  const raw = val === null ? '' : String(val);
  const safe = typeof val === 'string' && FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;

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

export async function queryIrisAnnexH1Tx(
  tx: TezAccountTx, opts?: { fromDate?: string; toDate?: string }, productFilter?: SQL
) {
  const period = await assertIrisAnnexAllowedTx(tx, 'H1', opts);
  const [prodRows, invRows, lineRows, purchased, whRows, layers] = await Promise.all([
    tx.select().from(products).where(and(eq(products.organizationId, period.organizationId), productFilter)).orderBy(asc(products.code)),
    queryTaxDocumentsTx(tx, 'sales', period),
    tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.organizationId, period.organizationId)),
    queryPurchasedQuantitiesTx(tx, period),
    tx.select({ id: warehouses.id, warehouseType: warehouses.warehouseType }).from(warehouses)
      .where(eq(warehouses.organizationId, period.organizationId)),
    reconstructHistoricalLayersTx(tx, period.organizationId, period.toDate),
  ]);
  const invSignById = new Map(invRows.map(i => [i.id, i.sign]));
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

  const closing = new Map<string, number>();

  for (const layer of layers) {
    if (!quarantineWhIds.has(layer.warehouseId)) {
      closing.set(layer.productId, (closing.get(layer.productId) ?? 0) + layer.qtyAsOf);
    }
  }

  return prodRows.map((p) => {
    const sold = salesByProd.get(p.id) ?? { qty: 0, taxable: 0n, tax: 0n };

    return {
      hsCode: p.hsCode ?? HS_CODE_MISSING,
      productCode: p.code,
      productName: p.name,
      purchasedQty: Number((purchased.get(p.id) ?? 0).toFixed(4)),
      soldQty: Number(sold.qty.toFixed(4)),
      closingQty: Number((closing.get(p.id) ?? 0).toFixed(4)),
      soldTaxableValue: minorToNumber(sold.taxable, period.baseDigits),
      outputSalesTax: minorToNumber(sold.tax, period.baseDigits),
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
  const period = await assertIrisAnnexAllowedTx(tx, 'J', opts);

  const [supRows, billRows, payRows] = await Promise.all([
    tx.select().from(suppliers).where(eq(suppliers.organizationId, period.organizationId)).orderBy(asc(suppliers.accountNumber)),
    queryTaxDocumentsTx(tx, 'purchases', period),
    queryWithholdingTx(tx, 'supplier', period),
  ]);
  const agg = new Map<string, { bills: number; sub: bigint; gst: bigint; wht: bigint }>();

  for (const b of billRows) {
    const prev = agg.get(b.partyId) ?? { bills: 0, sub: 0n, gst: 0n, wht: 0n };

    agg.set(b.partyId, {
      bills: b.docType === 'VI' && b.sign > 0 ? prev.bills + 1 : prev.bills,
      sub: prev.sub + b.taxable,
      gst: prev.gst + b.tax,
      wht: prev.wht,
    });
  }

  for (const p of payRows) {
    const prev = agg.get(p.partyId) ?? { bills: 0, sub: 0n, gst: 0n, wht: 0n };

    agg.set(p.partyId, { ...prev, wht: prev.wht + p.whtMinor });
  }

  return supRows.map((s) => {
    const row = agg.get(s.id) ?? { bills: 0, sub: 0n, gst: 0n, wht: 0n };

    return {
      supplierCode: s.accountNumber,
      supplierName: s.businessName,
      ntn: s.ntn ?? 'UNREGISTERED',
      filerStatus: s.isTaxFiler ? 'Filer' : 'Non-Filer',
      billCount: row.bills,
      taxablePurchases: minorToNumber(row.sub, period.baseDigits),
      inputSalesTax: minorToNumber(row.gst, period.baseDigits),
      whtWithheld: minorToNumber(row.wht, period.baseDigits),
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
