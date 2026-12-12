import { AsyncLocalStorage } from 'node:async_hooks';
import type { MiddlewareHandler } from 'hono';
import { DomainError } from './errors.js';
import { logInfo, logWarn } from './logger.js';
import type { ApiEnv } from './tenant-context.js';

const postingPaths = new Map([
  ['/api/pos/checkout', 'pos_checkout'],
  ['/api/sales/invoices', 'sales_invoice'],
  ['/api/sales/credits', 'sales_credit'],
  ['/api/sales/tranches', 'customer_receipt'],
  ['/api/purchases/bills', 'supplier_bill'],
  ['/api/purchases/payments', 'supplier_payment'],
  ['/api/purchases/credits', 'supplier_credit'],
  ['/api/inventory/adjustments', 'stock_adjustment'],
  ['/api/claims', 'claim'],
  ['/api/claims/settle-rma', 'supplier_rma'],
]);

const attempts = new AsyncLocalStorage<{ replayed: boolean }>();

export function recordReplay(): void {
  const attempt = attempts.getStore();

  if (attempt) {
    attempt.replayed = true;
  }
}

function postingOutcome(status: number, replayed: boolean, error?: Error) {
  if (status >= 500) {
    return 'failed';
  }

  if (error instanceof DomainError) {
    if (error.code === 'IDEMPOTENCY_PAYLOAD_MISMATCH') {
      return 'retry_mismatch';
    }

    if (error.code === 'INVOICE_TOTAL_CHANGED' || error.code === 'POS_QUOTE_CHANGED') {
      return 'price_changed';
    }
  }

  if (status < 200 || status >= 300) {
    return 'rejected';
  }

  return replayed ? 'replayed' : 'success';
}

export const observePosting: MiddlewareHandler<ApiEnv> = async (c, next) => {
  const workflow = c.req.method === 'POST' && postingPaths.get(c.req.path);

  if (!workflow) {
    return next();
  }

  const attempt = { replayed: false };
  const started = performance.now();

  await attempts.run(attempt, next);

  const status = c.res.status;
  const outcome = postingOutcome(status, attempt.replayed, c.error);
  const log = status >= 400 ? logWarn : logInfo;

  log('api.posting', 'Posting outcome', {
    workflow, outcome, status, durationMs: Math.round(performance.now() - started),
  });
};
