import type { DocumentDraftRef } from '@tezaccount/shared';
import { salesListQuery, type SalesListParams } from './sales-register-params';
import { requestJson } from '../../app/http-client';

export interface SalesRegisterInvoiceRow {
  id: string;
  docType: string;
  origin?: string;
  invoiceNumber: string;
  reference: string;
  notes?: string;
  customerId: string;
  customerName: string;
  customerAccountNo: string;
  invoiceDate: string;
  dueDate: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  credited: number;
  balanceDue: number;
  status: string;
  daysPastDue?: number | null;
  divisions: string[];
  lineCount: number;
  returnItems?: Array<{ productCode: string; productName: string; qty: number }>;
  restockType?: 'good_stock' | 'quarantine_claim' | 'mixed';
  journalEntryId: string | null;
}

export interface SalesRegisterCustomer {
  id: string;
  accountNumber: string;
  name: string;
  phone: string;
  termDays: number;
  creditLimit: number;
  openBalance: number;
  defaultDiscountPct: number;
  priceListId?: string | null;
}

export interface SalesRegisterProduct {
  id: string;
  code: string;
  name: string;
  salePrice: number;
  defaultBusinessUnitId: string | null;
  stockOnHand: number;
  lots: Array<{ id: string; lotCode: string; serialNumber?: string | null; qtyRemaining: number; supplierWarrantyUntil: string | null }>;
}

export interface SalesRegisterResponse {
  totalInvoices?: number;
  totalOpen?: number;
  invoices: SalesRegisterInvoiceRow[];
  customers: SalesRegisterCustomer[];
  products: SalesRegisterProduct[];
  businessUnits: Array<{ id: string; code: string; name: string }>;
  supportsSplitReceipts?: boolean;
  bankAccounts: Array<{ code: string; name: string }>;
  salespeople: Array<{ id: string; name: string; commissionRatePct: number }>;
  priceLists?: Array<{ id: string; name: string; isDefault: boolean }>;
}

export interface SalesInvoiceDetailResponse {
  org: { name: string; currency: string; fiscalMode: string };
  invoice: {
    id: string;
    docType: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
    status: string;
    reference: string;
    notes: string;
    priceListId?: string | null;
    priceListName?: string | null;
    subtotal: number;
    discount: number;
    tax: number;
    total: number;
    paid: number;
    credited: number;
    balanceDue: number;
  };
  customer: {
    id: string;
    name: string;
    accountNumber: string;
    phone: string;
    address: string;
    liveKhataToken: string;
  };
  lines: Array<{
    id: string; productId: string; productCode: string; productName: string;
    businessUnitId?: string; unitName: string; lotCode: string; serialNumber?: string | null; qty: number; qtyBase?: number; claimedQty?: number; creditedQty: number;
    unitPrice: number; discount: number; tax: number; lineTotal: number; claimExpiresAt: string | null;
  }>;
  slices: Array<{ businessUnitId?: string; unitName: string; original: number; paid: number; credited: number; remaining: number }>;
  journalLines: Array<{ code: string; account: string; description: string; debit: number; credit: number }>;
  fifoConsumptions: Array<{ qtyConsumed: number; unitCost: number; totalCost: number }>;
}

export interface NewInvoiceLineInput {
  productId: string;
  businessUnitId?: string;
  lotId?: string;
  qty: number;
  unitPriceMajor?: string | number;
  discountPct?: number;
  taxRatePct?: number;
}

export interface InvoiceReceiptInput {
  amountMajor: string | number;
  paymentMode?: string;
  bankAccountCode?: string;
  reference?: string;
  notes?: string;
}

export interface CreateFullSalesInvoicePayload {
  draft?: DocumentDraftRef;
  customerId: string;
  expectedTotalMinor?: string;
  priceListId?: string | null;
  invoiceDate: string;
  dueDate?: string;
  reference?: string;
  notes?: string;
  salespersonId?: string;
  overrideCreditLimit?: boolean;
  lines: NewInvoiceLineInput[];
  inlineReceipt?: InvoiceReceiptInput;
  inlineReceipts?: InvoiceReceiptInput[];
  idempotencyKey?: string;
}

export interface SalesRegisterParams extends SalesListParams {
  slim?: boolean;
  docType?: 'SI' | 'SC';
  statusFilter?: 'all' | 'open' | 'paid';
}

export function fetchSalesRegister(params?: SalesRegisterParams, signal?: AbortSignal): Promise<SalesRegisterResponse> {
  return requestJson<SalesRegisterResponse>('/api/sales/invoices' + salesListQuery(params), { signal });
}

export function fetchSalesInvoiceDetail(id: string, signal?: AbortSignal): Promise<SalesInvoiceDetailResponse> {
  return requestJson<SalesInvoiceDetailResponse>(`/api/sales/invoices/${encodeURIComponent(id)}/detail`, { signal });
}

export function createFullSalesInvoice(
  payload: CreateFullSalesInvoicePayload
): Promise<{ ok: boolean; invoiceNumber: string; invoiceId: string }> {
  const { idempotencyKey, ...body } = payload;

  return requestJson('/api/sales/invoices', {
    method: 'POST',
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    body: JSON.stringify(body),
  });
}

export function createBatchSalesInvoices(payload: {
  invoices: Array<Omit<CreateFullSalesInvoicePayload, 'idempotencyKey'>>;
  idempotencyKey?: string;
}): Promise<{ ok: boolean; count: number; invoices: Array<{ id: string; invoiceNumber: string; total: number }> }> {
  return requestJson('/api/sales/invoices/batch', {
    method: 'POST',
    headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : {},
    body: JSON.stringify({ invoices: payload.invoices }),
  });
}
