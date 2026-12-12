import { minorStringToBigInt, minorToDecimalString, minorToNumber, toMinor } from '@tezaccount/shared';
import type { InvoicePreviewLineInput } from './sales-preview.api';
import type { CreateFullSalesInvoicePayload, InvoiceReceiptInput } from './sales-register.api';
import type { SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import { planSettlement, type Settlement, type SettlementPlan } from './settlement-plan';

export function postableLines(lines: readonly SalesDraftLine[]): SalesDraftLine[] {
  return lines.filter((l) => l.productId && Number(l.qty) > 0);
}

export function buildInvoiceLines(lines: readonly SalesDraftLine[]): InvoicePreviewLineInput[] {
  return postableLines(lines).map((l) => ({
    productId: l.productId,
    lotId: l.lotId || undefined,
    businessUnitId: l.businessUnitId || undefined,
    qty: Number(l.qty),
    unitPriceMajor: l.unitPrice.trim() || undefined,
    discountPct: l.discountPct.trim() ? Number(l.discountPct) : undefined,
    taxRatePct: Number(l.taxRatePct) || 0,
  }));
}

export function buildInlineReceipt(plan: SettlementPlan, notes?: string): CreateFullSalesInvoicePayload['inlineReceipt'] {
  if (plan.kind !== 'pay') {
    return undefined;
  }

  const trimmedNotes = notes?.trim() || undefined;

  return {
    amountMajor: plan.amountMajor,
    paymentMode: plan.paymentMode,
    bankAccountCode: plan.accountCode,
    ...(trimmedNotes ? { notes: trimmedNotes } : {}),
  };
}

export interface ReceiptDraft {
  id: string;
  mode: string;
  bank: string;
  amount: string;
  notes: string;
}

function amountMinor(raw: string) {
  const value = raw.trim();

  return /^\d+(\.\d{1,2})?$/.test(value) ? toMinor(value) : 0n;
}

export function receiptMinor(receipts: readonly ReceiptDraft[]) {
  return receipts.reduce((sum, row) => sum + amountMinor(row.amount), 0n);
}

export interface InvoicePostCheckInput {
  customerId: string;
  lines: readonly SalesDraftLine[];
  settlement: Settlement;
  receipts: readonly ReceiptDraft[];
  expectedTotalMinor?: string;
}

export type InvoicePostCheck =
  | { ok: true; payments: InvoiceReceiptInput[]; expectedTotalMinor: string }
  | { ok: false; errorKey: 'newInvoice.selectCustomerAndLine' | 'inlineReceipt.selectBank' | 'newInvoice.totalUpdating' | 'inlineReceipt.invalidAmount' | 'inlineReceipt.excess' };

export function checkInvoicePost(input: InvoicePostCheckInput): InvoicePostCheck {
  if (!input.customerId || postableLines(input.lines).length === 0) {
    return { ok: false, errorKey: 'newInvoice.selectCustomerAndLine' };
  }

  const { expectedTotalMinor } = input;

  if (expectedTotalMinor === undefined) {
    return { ok: false, errorKey: 'newInvoice.totalUpdating' };
  }

  const payments: InvoiceReceiptInput[] = [];

  if (input.settlement === 'later') {
    return { ok: true, payments, expectedTotalMinor };
  }

  const split = input.receipts.length > 1;
  const totalMinor = minorStringToBigInt(expectedTotalMinor);

  for (const row of input.receipts) {
    if ((split || row.amount.trim()) && amountMinor(row.amount) <= 0n) {
      return { ok: false, errorKey: 'inlineReceipt.invalidAmount' };
    }

    const plan = planSettlement({
      settlement: input.settlement, typedAmount: row.amount.trim() || minorToDecimalString(totalMinor),
      total: minorToNumber(totalMinor), mode: row.mode, bank: row.bank,
    });

    if (plan.kind === 'missing-bank') {
      return { ok: false, errorKey: 'inlineReceipt.selectBank' };
    }

    const payment = buildInlineReceipt(plan, row.notes);

    if (payment) {
      payments.push(payment);
    }
  }

  if (split && receiptMinor(input.receipts) > totalMinor) {
    return { ok: false, errorKey: 'inlineReceipt.excess' };
  }

  return { ok: true, payments, expectedTotalMinor };
}
