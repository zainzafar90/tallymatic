import { and, asc, eq } from 'drizzle-orm';
import {
  businessUnits,
  inventoryCostLayers,
  products,
  stockLots,
  type TallymaticTx,
} from '@tallymatic/db';
import { mulQtyMinor } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { sanitizeMoneyCsv } from './csv-parser.helper.js';

export { importOpeningBalancesTx } from './octal-balances-importer.helper.js';

export interface ImportRowError {
  row: number;
  reason: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function optionalDate(raw: string | undefined): string | null {
  const v = (raw ?? '').trim();

  return ISO_DATE_RE.test(v) ? v : null;
}

interface ValidOpeningStockRow {
  code: string;
  name: string;
  saleMinor: bigint;
  costMinor: bigint;
  qtyRounded: number;
  lotCode: string;
  shelfExpiryDate: string | null;
  supplierWarrantyUntil: string | null;
}

export async function importProductsOpeningStockTx(
  tx: TallymaticTx,
  params: {
    organizationId: string; branchId: string; warehouseId: string;
    actorId?: string; entryDate: string; dryRun: boolean;
    parsed: Array<Record<string, string>>;
  }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  const [unitRows, existingProds, existingLots] = await Promise.all([
    tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
    tx.select({ id: products.id, code: products.code }).from(products).where(eq(products.organizationId, params.organizationId)),
    tx.select({ productId: stockLots.productId, warehouseId: stockLots.warehouseId, lotCode: stockLots.lotCode })
      .from(stockLots).where(eq(stockLots.organizationId, params.organizationId)),
  ]);
  const unit = unitRows[0];
  const prodIdByCode = new Map(existingProds.map((p) => [p.code.toUpperCase(), p.id]));
  const existingLotKeys = new Set(
    existingLots.filter((l) => l.warehouseId === params.warehouseId).map((l) => `${l.productId}::${l.lotCode.toUpperCase()}`)
  );
  const seenBatchLots = new Set<string>();
  const validRows: ValidOpeningStockRow[] = [];
  const errors: ImportRowError[] = [];

  /* Phase 1: Validate entire batch atomically before writing any stock or GL */
  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};

    if (r.__overflowcols) {
      errors.push({ row: i + 2, reason: 'Row has extra unquoted comma columns; quote amounts containing commas' });
      continue;
    }

    const code = (r.code || r.sku || r.itemcode || '').toUpperCase().trim();
    const name = (r.name || r.productname || r.itemname || '').trim();

    if (!code || !name) {
      errors.push({ row: i + 2, reason: 'Missing code/sku or name' });
      continue;
    }

    const saleMinor = sanitizeMoneyCsv(r.saleprice ?? r.salesprice ?? r.rate);
    const costMinor = sanitizeMoneyCsv(r.costprice ?? r.purchaseprice ?? r.cost);
    const qtyRaw = Number((r.openingqty || r.openingstock || r.qty || '0').replace(/,/g, ''));

    if (saleMinor === null || costMinor === null || !Number.isFinite(qtyRaw) || qtyRaw < 0) {
      errors.push({ row: i + 2, reason: 'Invalid or negative salePrice, costPrice, or openingQty' });
      continue;
    }

    const qtyRounded = Math.round(qtyRaw * 10000) / 10000;
    const lotCode = (r.lotcode || r.batchcode || `OS-${code}-${i + 1}`).trim();
    const existingPid = prodIdByCode.get(code);
    const batchKey = `${code}::${lotCode.toUpperCase()}`;

    if (qtyRounded > 0 && (seenBatchLots.has(batchKey) || (existingPid && existingLotKeys.has(`${existingPid}::${lotCode.toUpperCase()}`)))) {
      errors.push({ row: i + 2, reason: `Duplicate opening stock lot ${lotCode} for SKU ${code}` });
      continue;
    }

    if (qtyRounded > 0) {
      seenBatchLots.add(batchKey);
    }

    validRows.push({
      code, name, saleMinor, costMinor, qtyRounded, lotCode,
      shelfExpiryDate: optionalDate(r.shelfexpirydate),
      supplierWarrantyUntil: optionalDate(r.supplierwarrantyuntil),
    });
  }

  if (!params.dryRun && errors.length > 0) {
    throw new DomainError(
      `Opening stock import rejected: ${errors.length} invalid row(s) (${errors[0]?.reason ?? 'validation failed'})`,
      400,
      'INVALID_OPENING_STOCK'
    );
  }

  if (params.dryRun) {
    return { importedRows: validRows.length, skippedRows: errors.length, errors };
  }

  let totalOpeningMinor = 0n;

  for (const row of validRows) {
    let productId = prodIdByCode.get(row.code);

    if (!productId) {
      const [inserted] = await tx
        .insert(products)
        .values({
          organizationId: params.organizationId, code: row.code, name: row.name,
          salePriceMinor: row.saleMinor, purchaseCostMinor: row.costMinor,
          defaultBusinessUnitId: unit?.id ?? null, productType: 'stock',
        })
        .onConflictDoNothing()
        .returning({ id: products.id });

      if (inserted) {
        productId = inserted.id;
        prodIdByCode.set(row.code, productId);
      } else {
        const [found] = await tx.select({ id: products.id }).from(products)
          .where(and(eq(products.organizationId, params.organizationId), eq(products.code, row.code))).limit(1);

        productId = found?.id;
      }
    }

    if (productId && row.qtyRounded > 0) {
      const lineCostMinor = mulQtyMinor(row.qtyRounded, row.costMinor);
      const qtyStr = row.qtyRounded.toFixed(4);
      const [lot] = await tx.insert(stockLots).values({
        organizationId: params.organizationId, productId, warehouseId: params.warehouseId,
        lotCode: row.lotCode, receivedDate: params.entryDate,
        shelfExpiryDate: row.shelfExpiryDate, supplierWarrantyUntil: row.supplierWarrantyUntil,
        qtyReceivedBase: qtyStr, qtyRemainingBase: qtyStr,
      }).returning();

      await tx.insert(inventoryCostLayers).values({
        organizationId: params.organizationId, warehouseId: params.warehouseId, productId,
        lotId: lot?.id ?? null, sourceType: 'OS', sourceId: lot?.id ?? productId,
        layerDate: params.entryDate, qtyInBase: qtyStr, qtyRemainingBase: qtyStr,
        unitCostMinor: row.costMinor, remainingCostMinor: lineCostMinor,
      });
      totalOpeningMinor += lineCostMinor;
    }
  }

  if (totalOpeningMinor > 0n) {
    const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'OS');

    await postJournalInTx(tx, {
      organizationId: params.organizationId, branchId: params.branchId, actorId: params.actorId,
      voucherType: 'OS', voucherNo, entryDate: params.entryDate,
      memo: `Opening Stock Import (${validRows.length} rows)`,
      lines: [
        { accountCode: NOMINAL_CODES.STOCK, description: 'Imported Opening Stock', debitBaseMinor: totalOpeningMinor, creditBaseMinor: 0n, businessUnitId: unit?.id },
        { accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Stock Equity Offset', debitBaseMinor: 0n, creditBaseMinor: totalOpeningMinor, businessUnitId: unit?.id },
      ],
    });
  }

  return { importedRows: validRows.length, skippedRows: 0, errors: [] };
}
