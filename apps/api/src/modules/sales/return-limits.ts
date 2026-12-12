import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { prorateReturnMinor } from '@tezaccount/accounting-core';
import { auditLogs, claims, salesInvoiceLines, salesInvoices, type TezAccountTx } from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';

type SoldLine = typeof salesInvoiceLines.$inferSelect;

interface ReturnHistory {
  claimed: bigint;
  approved: bigint;
  tracedQty: bigint;
  tracedAmount: bigint;
}

export function isStockSale(line: SoldLine, consumptions: { qtyConsumedBase: string }[]) {
  if (consumptions.length === 0 && !line.lotId && !line.serialNumber) {
    return false;
  }

  const consumed = consumptions.reduce((sum, item) => sum + toMinor(item.qtyConsumedBase, 4), 0n);

  if (consumed !== toMinor(line.qtyBase, 4)) {
    throw new StateConflictError('Invoice line does not match its stock consumption', 'INCOMPLETE_SALE_CONSUMPTION');
  }

  return true;
}

export function returnQuantity(line: SoldLine, qty: number): bigint {
  if (line.serialNumber && qty !== 1) {
    throw new DomainError('Return or claim one whole serialized unit', 400, 'INVALID_SERIAL_QUANTITY');
  }

  return toMinor(qty, 4);
}

/* Caller holds the Sales Invoice lock. */
export async function loadReturnHistoryTx(tx: TezAccountTx, organizationId: string, invoiceNumber: string, lines: SoldLine[]) {
  const history = new Map<string, ReturnHistory>();
  const rows = await tx.select({
    id: claims.sourceInvoiceLineId, qty: claims.qtyBase, amount: claims.approvedAmountMinor,
  }).from(claims).where(and(
    eq(claims.organizationId, organizationId), inArray(claims.sourceInvoiceLineId, lines.map(line => line.id)), ne(claims.claimStatus, 'rejected')
  ));

  for (const row of rows) {
    if (row.id) {
      const prior = history.get(row.id) ?? { claimed: 0n, approved: 0n, tracedQty: 0n, tracedAmount: 0n };

      prior.claimed += toMinor(row.qty, 4);
      prior.approved += row.amount;
      history.set(row.id, prior);
    }
  }

  /* Interleaving changes which remedy receives rounding remainders. */
  if (lines.some(line => history.has(line.id) && toMinor(line.creditedQtyBase, 4) > 0n)) {
    const credits = await tx.select({
      id: sql<string>`${auditLogs.diffJson}->'sourceLines'->(${salesInvoiceLines.lineNo} - 1)->>'sourceLineId'`,
      qty: salesInvoiceLines.qtyBase, amount: salesInvoiceLines.lineTotalMinor,
    }).from(salesInvoices)
      .innerJoin(salesInvoiceLines, eq(salesInvoiceLines.invoiceId, salesInvoices.id))
      .innerJoin(auditLogs, eq(auditLogs.entityId, salesInvoices.id))
      .where(and(
        eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.docType, 'SC'), eq(salesInvoices.reference, invoiceNumber),
        eq(auditLogs.organizationId, organizationId), eq(auditLogs.entityType, 'sales_credit'), eq(auditLogs.eventType, 'post')
      ));

    for (const credit of credits) {
      const prior = history.get(credit.id);

      if (prior) {
        prior.tracedQty += toMinor(credit.qty, 4);
        prior.tracedAmount += credit.amount;
      }
    }
  }

  return history;
}

export function validateReturn(
  line: SoldLine, history: ReturnHistory | undefined, qty: bigint, kind: 'claim' | 'credit', requestedMinor?: bigint
) {
  const sold = toMinor(line.qtyBase, 4);
  const credited = toMinor(line.creditedQtyBase, 4);
  const prior = credited + (history?.claimed ?? 0n);

  if (qty <= 0n || prior + qty > sold) {
    const code = kind === 'claim' ? 'CLAIM_QTY_EXCEEDED' : 'EXCESS_RETURN_QTY';

    throw new DomainError('Quantity exceeds remaining returnable quantity on invoice line', 400, code);
  }

  const value = prorateReturnMinor(line.lineTotalMinor, sold, qty, prior);
  const amount = requestedMinor ?? value;
  const untracedQty = credited - (history?.tracedQty ?? 0n);
  const creditedMinor = (history?.tracedAmount ?? 0n) + prorateReturnMinor(line.lineTotalMinor, sold, untracedQty);
  const remaining = line.lineTotalMinor - creditedMinor - (history?.approved ?? 0n);

  if (amount > value || amount > remaining) {
    const code = kind === 'claim' ? 'CLAIM_AMOUNT_EXCEEDED' : 'EXCESS_RETURN_AMOUNT';

    throw new DomainError('Amount exceeds the remaining value of the returned units', 400, code);
  }

  return { sold, credited, prior, amount };
}
