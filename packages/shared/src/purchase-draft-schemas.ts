import { z } from 'zod';
import { PAYMENT_MODES, TRANCHE_ALLOCATION_MODES } from './enums.js';

const id = z.union([z.string().uuid(), z.literal('')]);
const key = z.string().min(1).max(120);
const field = z.string().max(48);
const notes = z.string().max(1000);

export const billDraftSchema = z.object({
  kind: z.literal('bill'),
  supplierId: id,
  sourcePoId: id,
  receipt: z.object({
    id: z.string().uuid(),
    lines: z.array(z.object({ id: z.string().uuid(), expectedBilled: z.number().nonnegative() })).min(1).max(500),
  }).optional(),
  hdr: z.object({ billDate: field, dueDate: field, reference: z.string().max(120), notes }),
  fxFields: z.object({ currencyCode: field, exchangeRate: field, shipmentRef: z.string().max(64) }),
  prodRows: z.array(z.object({
    key, productId: id, qty: field, unitCost: field, taxRatePct: field, lotCode: z.string().max(80),
    warrantyDays: field, shelfExpiryDate: field.optional(), serialNumber: z.string().max(120).optional(),
  })).max(500),
  expRows: z.array(z.object({
    key, lineRole: z.enum(['expense', 'landed_cost_clearing', 'fixed_asset']).optional(),
    accountCode: field, description: z.string().max(240), amount: field, taxRatePct: field,
    assetCode: field.optional(), assetCategory: z.string().max(64).optional(), usefulLifeMonths: field.optional(),
    depreciationMethod: z.enum(['slm', 'wdv']).optional(), wdvRatePct: field.optional(),
  })).max(50),
  settlement: z.enum(['now', 'later']),
  pay: z.object({ amount: field, bank: field, mode: field }),
});

export const goodsReceiptDraftSchema = z.object({
  kind: z.literal('goods_receipt'),
  sourcePoId: z.string().uuid(),
  supplierId: z.string().uuid(),
  date: field,
  notes,
  lines: z.array(z.object({
    orderLineId: z.string().uuid(), expectedReceived: z.number().nonnegative(), qty: field,
    lotCode: z.string().max(80), serialNumber: z.string().max(120), expiry: field, warrantyUntil: field,
  })).min(1).max(500),
});

export const paymentDraftSchema = z.object({
  kind: z.literal('payment'),
  supplierId: id,
  paymentDate: field,
  paymentMode: z.enum(PAYMENT_MODES),
  cashMajor: field, whtPreset: field, whtMajor: field, bankCode: field,
  allocationMode: z.enum(TRANCHE_ALLOCATION_MODES),
  currencyCode: field, exchangeRate: field, notes: z.string().max(500),
});

export type BillDraft = z.infer<typeof billDraftSchema>;
export type GoodsReceiptDraft = z.infer<typeof goodsReceiptDraftSchema>;
export type PaymentDraft = z.infer<typeof paymentDraftSchema>;

export function billTemplate(payload: BillDraft): BillDraft {
  return {
    ...payload,
    sourcePoId: '',
    receipt: undefined,
    hdr: { billDate: '', dueDate: '', reference: '', notes: payload.hdr.notes },
    fxFields: { currencyCode: payload.fxFields.currencyCode, exchangeRate: '', shipmentRef: '' },
    prodRows: payload.prodRows.map((line, i) => ({ ...line, key: 'p-' + i, lotCode: '', serialNumber: '', shelfExpiryDate: '' })),
    expRows: payload.expRows.map((line, i) => ({ ...line, key: 'e-' + i, assetCode: '' })),
    settlement: 'later',
    pay: { amount: '', bank: '', mode: 'cash' },
  };
}
