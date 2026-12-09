import { onHandAt, type StockLocationRow } from './stock-transfer-math';
import type { TransferLine } from './stock-transfer-line';

export type TransferAttempt = {
  transferDate: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  productId: string;
  qty: number;
  notes: string | undefined;
  idempotencyKey: string;
};

export type TransferAttempts = Map<string, TransferAttempt>;

export interface TransferDraft {
  today: string;
  fromId: string;
  toId: string;
  notes: string;
}

export function exceedsCombinedStock(
  lines: readonly TransferLine[],
  rows: StockLocationRow[],
  fromId: string,
  attempts: TransferAttempts
): boolean {
  const wanted = new Map<string, number>();

  for (const line of lines) {
    if (!attempts.has(line.key)) {
      wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + Number(line.qty));
    }
  }

  return [...wanted].some(([productId, qty]) => qty > onHandAt(rows, productId, fromId));
}

export function attemptFor(attempts: TransferAttempts, line: TransferLine, draft: TransferDraft): TransferAttempt {
  const existing = attempts.get(line.key);

  if (existing) {
    return existing;
  }

  const attempt: TransferAttempt = {
    transferDate: draft.today,
    fromWarehouseId: draft.fromId,
    toWarehouseId: draft.toId,
    productId: line.productId,
    qty: Number(line.qty),
    notes: draft.notes || undefined,
    idempotencyKey: line.key,
  };

  attempts.set(line.key, attempt);

  return attempt;
}
