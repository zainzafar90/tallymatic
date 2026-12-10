import { requestJson } from '../../app/http-client';

export interface SalesRegisterInvoiceRow {
  id: string;
  docType: string;
  invoiceNumber: string;
  reference: string;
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
}

export interface SalesRegisterProduct {
  id: string;
  code: string;
  name: string;
  salePrice: number;
  defaultBusinessUnitId: string | null;
  stockOnHand: number;
  lots: Array<{ id: string; lotCode: string; qtyRemaining: number; supplierWarrantyUntil: string | null }>;
}

export interface SalesRegisterResponse {
  totalInvoices?: number;
  invoices: SalesRegisterInvoiceRow[];
  customers: SalesRegisterCustomer[];
  products: SalesRegisterProduct[];
  businessUnits: Array<{ id: string; code: string; name: string }>;
  bankAccounts: Array<{ code: string; name: string }>;
  salespeople: Array<{ id: string; name: string; commissionRatePct: number }>;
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
    businessUnitId?: string; unitName: string; lotCode: string; qty: number; creditedQty: number;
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

export interface CreateFullSalesInvoicePayload {
  customerId: string;
  invoiceDate: string;
  dueDate?: string;
  reference?: string;
  notes?: string;
  salespersonId?: string;
  overrideCreditLimit?: boolean;
  lines: NewInvoiceLineInput[];
  inlineReceipt?: {
    amountMajor: string | number;
    paymentMode?: string;
    bankAccountCode?: string;
    reference?: string;
  };
  idempotencyKey?: string;
}

export interface SalesRegisterParams {
  limit?: number;
  offset?: number;
  q?: string;
  slim?: boolean;
  docType?: 'SI' | 'SC';
  statusFilter?: 'all' | 'open' | 'paid';
  customerId?: string;
  customerIds?: string[];
  dateFrom?: string;
  dateTo?: string;
}

export function fetchSalesRegister(params?: SalesRegisterParams, signal?: AbortSignal): Promise<SalesRegisterResponse> {
  const qs = new URLSearchParams();

  if (params?.limit !== undefined) {
    qs.set('limit', String(params.limit));
  }

  if (params?.offset) {
    qs.set('offset', String(params.offset));
  }

  if (params?.q?.trim()) {
    qs.set('q', params.q.trim());
  }

  if (params?.slim) {
    qs.set('slim', '1');
  }

  if (params?.docType) {
    qs.set('docType', params.docType);
  }

  if (params?.statusFilter && params.statusFilter !== 'all') {
    qs.set('statusFilter', params.statusFilter);
  }

  if (params?.customerId) {
    qs.set('customerId', params.customerId);
  }

  if (params?.customerIds && params.customerIds.length > 0) {
    qs.set('customerIds', params.customerIds.join(','));
  }

  if (params?.dateFrom) {
    qs.set('dateFrom', params.dateFrom);
  }

  if (params?.dateTo) {
    qs.set('dateTo', params.dateTo);
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<SalesRegisterResponse>(`/api/sales/invoices${suffix}`, { signal });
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
