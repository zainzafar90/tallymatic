import { and, eq, inArray, sql } from 'drizzle-orm';
import { categories, products, productUoms, uoms, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { resolveCategorySubtreeIdsTx } from '../masters/category-tree.helper.js';
import { reportTable } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function reportProductsTx(tx: TezAccountTx, req: ReportRunRequest) {
  const categoryIds = req.categoryId && await resolveCategorySubtreeIdsTx(tx, req.organizationId, [req.categoryId]);

  return and(
    eq(products.organizationId, req.organizationId), req.productId ? eq(products.id, req.productId) : undefined,
    categoryIds ? inArray(products.categoryId, categoryIds) : undefined
  );
}

export async function productDirectoryTx(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const filter = await reportProductsTx(tx, req);
  const base = { sku: products.code, product: products.name, category: categories.name };
  const identity = [
    { key: 'sku', label: 'SKU' }, { key: 'product', label: 'Product' }, { key: 'category', label: 'Category' },
  ];
  const category = and(eq(categories.organizationId, req.organizationId), eq(categories.id, products.categoryId));

  if (variant === 'multi_unit_price') {
    const packs = await tx.select({
      ...base, unit: uoms.code, factor: productUoms.conversionFactor,
      price: sql<bigint>`coalesce(${productUoms.salePriceMinor}, round(${products.salePriceMinor} * ${productUoms.conversionFactor}))`.mapWith(BigInt),
    }).from(products).leftJoin(categories, category)
      .innerJoin(productUoms, and(eq(productUoms.organizationId, req.organizationId), eq(productUoms.productId, products.id)))
      .innerJoin(uoms, and(eq(uoms.organizationId, req.organizationId), eq(uoms.id, productUoms.uomId)))
      .where(filter).orderBy(products.code, uoms.code);
    const rows = packs.map(row => ({ ...row, price: minorToNumber(row.price), factor: Number(row.factor) }));

    return reportTable(req, [...identity, { key: 'unit', label: 'UOM' },
      { key: 'factor', label: 'Base Units', type: 'number' }, { key: 'price', label: 'Sale Price', type: 'number' },
    ], rows, { products: new Set(rows.map(r => r.sku)).size });
  }

  const items = await tx.select({
    ...base, barcode: products.barcode, hsCode: products.hsCode, productType: products.productType, status: products.status,
    purchaseCost: products.purchaseCostMinor, salePrice: products.salePriceMinor, unit: uoms.code,
  }).from(products).leftJoin(categories, category)
    .leftJoin(uoms, and(eq(uoms.organizationId, req.organizationId), eq(uoms.id, products.baseUomId)))
    .where(filter).orderBy(products.code);

  if (variant === 'product_rates') {
    const rows = items.map(({ sku, product, category, unit, purchaseCost, salePrice }) => ({
      sku, product, category, unit, purchaseCost: minorToNumber(purchaseCost), salePrice: minorToNumber(salePrice),
    }));

    return reportTable(req, [...identity, { key: 'unit', label: 'UOM' },
      { key: 'purchaseCost', label: 'Purchase Cost', type: 'number' }, { key: 'salePrice', label: 'Sale Price', type: 'number' },
    ], rows, { products: rows.length });
  }

  const rows = items.map(({ sku, product, category, unit, barcode, hsCode, productType, status }) =>
    ({ sku, product, category, unit, barcode, hsCode, productType, status }));

  return reportTable(req, [...identity, { key: 'unit', label: 'UOM' }, { key: 'barcode', label: 'Barcode' },
    { key: 'hsCode', label: 'HS Code' }, { key: 'productType', label: 'Product Type' }, { key: 'status', label: 'Status' },
  ], rows, { products: rows.length });
}
