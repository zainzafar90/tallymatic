import { asc } from 'drizzle-orm';
import {
  businessUnits,
  inventoryCostLayers,
  products,
  stockLots,
  type TallymaticTx,
} from '@tallymatic/db';
import { mulQtyMinor, toMinor } from '@tallymatic/shared';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export { importOpeningBalancesTx } from './octal-balances-importer.helper.js';

export interface ImportRowError {
  row: number;
  reason: string;
}

function parseNonNegMinor(raw: string | number | undefined): bigint | null {
  try {
    const val = toMinor(raw === undefined || raw === '' ? 0 : raw);

    return val >= 0n ? val : null;
  } catch {
    return null;
  }
}

export async function importProductsOpeningStockTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    branchId: string;
    warehouseId: string;
    actorId?: string;
    entryDate: string;
    dryRun: boolean;
    parsed: Array<Record<string, string>>;
  }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  const [unit] = await tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)).limit(1);
  const errors: ImportRowError[] = [];
  let importedRows = 0;
  let skippedRows = 0;
  let totalOpeningMinor = 0n;

  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};
    const code = (r.code || r.sku || '').toUpperCase();
    const name = r.name || r.productname;

    if (!code || !name) {
      errors.push({ row: i + 2, reason: 'Missing code/sku or name' });
      skippedRows += 1;
      continue;
    }

    const saleMinor = parseNonNegMinor(r.saleprice || r.rate);
    const costMinor = parseNonNegMinor(r.costprice || r.cost);
    const qtyRaw = Number(r.openingqty || r.qty || 0);

    if (saleMinor === null || costMinor === null || !Number.isFinite(qtyRaw) || qtyRaw < 0) {
      errors.push({ row: i + 2, reason: 'Invalid or negative salePrice, costPrice, or openingQty' });
      skippedRows += 1;
      continue;
    }

    const qtyRounded = Math.round(qtyRaw * 10000) / 10000;

    if (!params.dryRun) {
      const [prod] = await tx
        .insert(products)
        .values({
          organizationId: params.organizationId,
          code,
          name,
          salePriceMinor: saleMinor,
          purchaseCostMinor: costMinor,
          defaultBusinessUnitId: unit?.id ?? null,
          productType: 'stock',
        })
        .onConflictDoNothing()
        .returning();

      if (!prod) {
        skippedRows += 1;
        continue;
      }

      if (qtyRounded > 0) {
        const lineCostMinor = mulQtyMinor(qtyRounded, costMinor);
        const qtyStr = qtyRounded.toFixed(4);
        const [lot] = await tx
          .insert(stockLots)
          .values({
            organizationId: params.organizationId,
            productId: prod.id,
            warehouseId: params.warehouseId,
            lotCode: r.lotcode || `OS-${code}`,
            receivedDate: params.entryDate,
            qtyReceivedBase: qtyStr,
            qtyRemainingBase: qtyStr,
          })
          .returning();

        await tx.insert(inventoryCostLayers).values({
          organizationId: params.organizationId,
          warehouseId: params.warehouseId,
          productId: prod.id,
          lotId: lot?.id ?? null,
          sourceType: 'OS',
          sourceId: lot?.id ?? prod.id,
          layerDate: params.entryDate,
          qtyInBase: qtyStr,
          qtyRemainingBase: qtyStr,
          unitCostMinor: costMinor,
          remainingCostMinor: lineCostMinor,
        });
        totalOpeningMinor += lineCostMinor;
      }
    }

    importedRows += 1;
  }

  if (!params.dryRun && totalOpeningMinor > 0n) {
    const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'OS');

    await postJournalInTx(tx, {
      organizationId: params.organizationId,
      branchId: params.branchId,
      actorId: params.actorId,
      voucherType: 'OS',
      voucherNo,
      entryDate: params.entryDate,
      memo: `Octal Import Opening Stock (${importedRows} products)`,
      lines: [
        { accountCode: NOMINAL_CODES.STOCK, description: 'Imported Opening Stock', debitBaseMinor: totalOpeningMinor, creditBaseMinor: 0n, businessUnitId: unit?.id },
        { accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Stock Equity Offset', debitBaseMinor: 0n, creditBaseMinor: totalOpeningMinor, businessUnitId: unit?.id },
      ],
    });
  }

  return { importedRows, skippedRows, errors };
}
