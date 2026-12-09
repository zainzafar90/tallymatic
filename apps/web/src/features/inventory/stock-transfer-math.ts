export interface StockLocationRow {
  productId: string;
  warehouseId: string;
  qty: number;
}

export interface TransferPreview {
  fromBefore: number;
  fromAfter: number;
  toBefore: number;
  toAfter: number;
  exceedsAvailable: boolean;
}

export function onHandAt(rows: StockLocationRow[], productId: string, warehouseId: string): number {
  const row = rows.find((r) => r.productId === productId && r.warehouseId === warehouseId);

  return row?.qty ?? 0;
}

export function previewTransfer(fromBefore: number, toBefore: number, qty: number): TransferPreview {
  const moved = Number.isFinite(qty) && qty > 0 ? qty : 0;
  const round = (n: number) => Number(n.toFixed(4));

  return {
    fromBefore,
    fromAfter: round(fromBefore - moved),
    toBefore,
    toAfter: round(toBefore + moved),
    exceedsAvailable: moved > fromBefore,
  };
}
