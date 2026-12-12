import { z } from 'zod';
import { billDraftSchema, billTemplate, goodsReceiptDraftSchema, paymentDraftSchema } from './purchase-draft-schemas.js';

const id = z.union([z.string().uuid(), z.literal('')]);
const field = z.string().max(48);
const key = z.string().min(1).max(120);

export const documentDraftRefSchema = z.object({ id: z.string().uuid(), revision: z.number().int().positive() });
export const documentDraftPostingSchema = z.object({ draft: documentDraftRefSchema.optional() });
export const DOCUMENT_DRAFT_RESOURCES = {
  invoice: 'sales_invoices', receipt: 'tranche_receipts', dispatch: 'gdn', journal: 'manual_journals',
  bank_payment: 'expense_vouchers', bank_receipt: 'other_receipts', transfer: 'bank_transfers',
  bill: 'supplier_bills', goods_receipt: 'grn', payment: 'supplier_payments',
} as const;

export const documentDraftKindSchema = z.enum(Object.keys(DOCUMENT_DRAFT_RESOURCES) as (keyof typeof DOCUMENT_DRAFT_RESOURCES)[]);
export type DocumentDraftKind = z.infer<typeof documentDraftKindSchema>;

export function supportsTemplate(kind: DocumentDraftKind) {
  return ['invoice', 'journal', 'bank_payment', 'bank_receipt', 'transfer', 'bill'].includes(kind);
}

const dispatchDraftSchema = z.object({
  quantities: z.array(z.object({ orderLineId: z.string().uuid(), value: field })).max(500).optional(),
  kind: z.literal('dispatch'), orderId: z.string().uuid(), orderNumber: z.string().max(64), expectedVersion: z.number().int().positive(),
  docDate: z.string().max(10), warehouseId: id, notes: z.string().max(400),
});
const bankDraftSchema = z.object({
  kind: z.enum(['bank_payment', 'bank_receipt', 'transfer']),
  entryDate: field, fromCode: field, toCode: field, offsetCode: field,
  amount: field, exchangeRate: field, memo: z.string().max(500),
});
const journalDraftSchema = z.object({
  kind: z.literal('journal'), entryDate: field, memo: z.string().max(500),
  lines: z.array(z.object({ accountCode: field, debit: field, credit: field, projectId: z.string().uuid().optional() })).min(2).max(500),
});

const invoiceDraftSchema = z.object({
  kind: z.literal('invoice'),
  customerId: id,
  hdr: z.object({
    invoiceDate: field, dueDate: field, reference: z.string().max(120), salespersonId: id,
    notes: z.string().max(1000), priceListId: z.union([id, z.literal('standard')]),
  }),
  lines: z.array(z.object({
    key, productId: id, lotId: id, businessUnitId: id, qty: field, unitPrice: field, discountPct: field, taxRatePct: field,
  })).min(1).max(500),
  settlement: z.enum(['now', 'later']),
  receipts: z.array(z.object({
    id: key, mode: field, bank: field, amount: field, notes: z.string().max(500),
  })).max(25),
});

const receiptDraftSchema = z.object({
  kind: z.literal('receipt'),
  values: z.object({
    customerId: id, paymentDate: field, amount: field, wht: field, method: z.enum(['cash', 'bank', 'cheque']),
    bankCode: field, chequeNo: z.string().max(64), chequeBank: z.string().max(120), chequeDate: field,
    notes: z.string().max(500), splitMode: z.enum(['pro_rata', 'priority_waterfall']),
  }),
  picks: z.record(z.string().uuid(), field).refine(value => Object.keys(value).length <= 500),
});

export const documentDraftPayloadSchema = z.discriminatedUnion('kind', [
  invoiceDraftSchema, receiptDraftSchema, dispatchDraftSchema, bankDraftSchema, journalDraftSchema,
  billDraftSchema, goodsReceiptDraftSchema, paymentDraftSchema,
]);
export const saveDocumentDraftSchema = z.object({
  name: key.trim().min(1), template: z.boolean(), source: documentDraftRefSchema.optional(), payload: documentDraftPayloadSchema,
}).refine(row => !row.template || supportsTemplate(row.payload.kind), { message: 'Templates are unavailable for this document' });

export type DocumentDraftRef = z.infer<typeof documentDraftRefSchema>;
export type DocumentDraftPayload = z.infer<typeof documentDraftPayloadSchema>;
export type SaveDocumentDraft = z.infer<typeof saveDocumentDraftSchema>;
export type DocumentDraftSummary = DocumentDraftRef & { template: boolean; name: string; updatedAt: string };
export type SavedDocumentDraft = DocumentDraftSummary & { payload: DocumentDraftPayload };

export function invoiceTemplate(payload: z.infer<typeof invoiceDraftSchema>): z.infer<typeof invoiceDraftSchema> {
  return {
    ...payload,
    hdr: { ...payload.hdr, invoiceDate: '', dueDate: '', reference: '' },
    lines: payload.lines.map(line => ({ ...line, lotId: '' })),
    settlement: 'later',
    receipts: [],
  };
}

export function documentTemplate(payload: DocumentDraftPayload): DocumentDraftPayload {
  switch (payload.kind) {
    case 'invoice':
      return invoiceTemplate(payload);
    case 'bill':
      return billTemplate(payload);
    case 'journal':
      return { ...payload, entryDate: '' };
    case 'bank_payment':
    case 'bank_receipt':
    case 'transfer':
      return { ...payload, entryDate: '', exchangeRate: '' };
    default:
      throw new Error('Unsupported template');
  }
}
