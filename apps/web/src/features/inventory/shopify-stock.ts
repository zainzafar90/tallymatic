import { minorToDecimalString, toMinor } from '@tezaccount/shared';
import type { SnapshotRow } from './shopify-snapshot';

export interface LocalStock {
  sku: string | null;
  code: string;
  name: string;
  unit: string | null;
  onHand: string;
}

export type ComparisonStatus = 'availableOnly' | 'notStocked' | 'matched' | 'different' | 'missingSku' | 'missingLocation' | 'missingQuantity'
  | 'invalidQuantity' | 'duplicateSnapshot' | 'duplicateProduct' | 'missingProductSku' | 'unmapped' | 'missingSnapshot';

export interface ComparisonRow {
  sku: string;
  record?: number;
  quantity?: string;
  product?: LocalStock;
  status: ComparisonStatus;
  difference: string | null;
}

function quantity(units: bigint): string {
  return minorToDecimalString(units, 4).replace(/\.?0+$/, '');
}

function issue(row: SnapshotRow, repeated: boolean, products: LocalStock[]): ComparisonStatus | null {
  if (!row.location.trim()) {
    return 'missingLocation';
  }

  if (!row.sku.trim()) {
    return 'missingSku';
  }

  if (repeated) {
    return 'duplicateSnapshot';
  }

  if (!row.quantity) {
    return 'missingQuantity';
  }

  if (row.quantity.toLowerCase() === 'not stocked') {
    return 'notStocked';
  }

  if (!/^-?\d{1,14}(\.\d{1,4})?$/.test(row.quantity)) {
    return 'invalidQuantity';
  }

  if (!products.length) {
    return 'unmapped';
  }

  return products.length === 1 ? null : 'duplicateProduct';
}

export function compareShopifyStock(rows: SnapshotRow[], stock: LocalStock[]): ComparisonRow[] {
  const products = new Map<string, LocalStock[]>();
  const occurrences = new Map<string, number>();

  for (const product of stock) {
    if (product.sku?.trim()) {
      const matches = products.get(product.sku) ?? [];

      matches.push(product);
      products.set(product.sku, matches);
    }
  }

  for (const row of rows) {
    if (row.location.trim()) {
      occurrences.set(row.sku, (occurrences.get(row.sku) ?? 0) + 1);
    }
  }

  const results: ComparisonRow[] = [];

  for (const row of rows) {
    const matches = products.get(row.sku) ?? [];
    const problem = issue(row, (occurrences.get(row.sku) ?? 0) > 1, matches);
    const product = matches.length === 1 && row.location.trim() ? matches[0] : undefined;

    if (problem || !product) {
      results.push({ ...row, product, status: problem ?? 'unmapped', difference: null });

      continue;
    }

    if (row.basis === 'available') {
      results.push({ ...row, product, status: 'availableOnly', difference: null });

      continue;
    }

    const delta = toMinor(product.onHand, 4) - toMinor(row.quantity, 4);

    results.push({ ...row, product, status: delta ? 'different' : 'matched', difference: quantity(delta) });
  }

  for (const product of stock) {
    const sku = product.sku ?? '';

    if (!sku.trim() || !occurrences.has(sku)) {
      results.push({ sku, product, status: sku.trim() ? 'missingSnapshot' : 'missingProductSku', difference: null });
    }
  }

  return results;
}
