import type { InvoicePreviewLineInput } from './sales-preview.api';
import type { CreateFullSalesInvoicePayload } from './sales-register.api';
import type { SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import { planSettlement, type Settlement, type SettlementPlan } from './settlement-plan';

export function postableLines(lines: readonly SalesDraftLine[]): SalesDraftLine[] {
  return lines.filter((l) => l.productId && Number(l.qty) > 0);
}

export function buildInvoiceLines(lines: readonly SalesDraftLine[]): CreateFullSalesInvoicePayload['lines'] {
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

export function previewLinesOf(lines: readonly SalesDraftLine[]): InvoicePreviewLineInput[] {
  return lines.map((l) => ({
    productId: l.productId,
    businessUnitId: l.businessUnitId || undefined,
    lotId: l.lotId || undefined,
    qty: Number(l.qty) || 0,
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

export interface InvoicePostCheckInput {
  customerId: string;
  lines: readonly SalesDraftLine[];
  settlement: Settlement;
  receipt: { amount: string; bank: string; mode: string };
  total: number;
  totalIsStale: boolean;
}

export type InvoicePostCheck =
  | { ok: true; plan: SettlementPlan }
  | { ok: false; errorKey: 'newInvoice.selectCustomerAndLine' | 'inlineReceipt.selectBank' | 'newInvoice.totalUpdating' };

export function checkInvoicePost(input: InvoicePostCheckInput): InvoicePostCheck {
  if (!input.customerId || postableLines(input.lines).length === 0) {
    return { ok: false, errorKey: 'newInvoice.selectCustomerAndLine' };
  }

  const plan = planSettlement({
    settlement: input.settlement, typedAmount: input.receipt.amount, total: input.total, mode: input.receipt.mode, bank: input.receipt.bank,
  });

  if (plan.kind === 'missing-bank') {
    return { ok: false, errorKey: 'inlineReceipt.selectBank' };
  }

  if (input.settlement === 'now' && !input.receipt.amount.trim() && input.totalIsStale) {
    return { ok: false, errorKey: 'newInvoice.totalUpdating' };
  }

  return { ok: true, plan };
}
