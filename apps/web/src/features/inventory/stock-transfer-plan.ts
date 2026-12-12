import { onHandAt, type StockLocationRow } from './stock-transfer-math';
import type { TransferLine } from './stock-transfer-line';

export type TransferAttempt = {
  transferDate: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  productId: string;
  qty: number;
  serialNumber?: string;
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
      wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + toTenThousandths(line.qty));
    }
  }

  return [...wanted].some(([productId, qty]) => qty > toTenThousandths(onHandAt(rows, productId, fromId)));
}

export function toTenThousandths(value: string | number): number {
  const [whole = '0', fraction = ''] = String(value).trim().split('.');
  const digits = `${whole}${fraction.padEnd(4, '0').slice(0, 4)}`;
  const parsed = Number.parseInt(digits, 10);

  return Number.isFinite(parsed) ? parsed : 0;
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
    serialNumber: line.serialNumber?.trim() || undefined,
    notes: draft.notes || undefined,
    idempotencyKey: line.key,
  };

  attempts.set(line.key, attempt);

  return attempt;
}
