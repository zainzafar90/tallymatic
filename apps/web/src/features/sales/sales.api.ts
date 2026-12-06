import { requestJson } from '../../app/http-client';

export interface SalesDocLine {
  id: string;
  productId: string;
  productName: string;
  qtyOrdered: number;
  qtyDispatched: number;
  qtyInvoiced: number;
  unitPrice: number;
  discountPct: number;
  taxPct: number;
  lineTotal: number;
}

export interface SalesPipelineDoc {
  id: string;
  docType: string;
  docNumber: string;
  customerId: string;
  customerName: string;
  docDate: string;
  dueDate: string | null;
  total: number;
  status: string;
  notes: string | null;
  lines: SalesDocLine[];
}

export interface SalesPipelineOverview {
  quotes: SalesPipelineDoc[];
  orders: SalesPipelineDoc[];
  dispatches: Array<{ id: string; docNumber: string; docDate: string; customerName: string; status: string; notes: string | null }>;
  invoices: Array<{ id: string; docType: string; invoiceNumber: string; customerName: string; invoiceDate: string; dueDate: string; total: number; balanceDue: number; status: string }>;
  customers: Array<{ id: string; name: string; discountPct: number }>;
  products: Array<{ id: string; code: string; name: string; salePrice: number; businessUnitId: string | null }>;
  businessUnits: Array<{ id: string; code: string; name: string }>;
  employees: Array<{ id: string; code: string; name: string; commissionEligible: boolean }>;
  warehouses: Array<{ id: string; code: string; name: string }>;
}

export function fetchSalesPipelineOverview(): Promise<SalesPipelineOverview> {
  return requestJson<SalesPipelineOverview>('/api/sales/pipeline');
}

export function createSalesPipelineDocApi(payload: Record<string, unknown>) {
  return requestJson('/api/sales/pipeline', { method: 'POST', body: JSON.stringify(payload) });
}

export function convertQuoteToOrderApi(quoteId: string) {
  return requestJson(`/api/sales/quotes/${quoteId}/convert`, { method: 'POST', body: JSON.stringify({}) });
}

export function dispatchSalesOrderApi(orderId: string, payload: { docDate: string; warehouseId?: string; notes?: string }) {
  return requestJson(`/api/sales/orders/${orderId}/dispatch`, { method: 'POST', body: JSON.stringify(payload) });
}

export function convertOrderToInvoiceApi(orderId: string, payload: { invoiceDate: string; dueDate?: string }) {
  return requestJson(`/api/sales/orders/${orderId}/invoice`, { method: 'POST', body: JSON.stringify(payload) });
}

export function createSalesCreditApi(payload: Record<string, unknown>) {
  return requestJson('/api/sales/credits', { method: 'POST', body: JSON.stringify(payload) });
}
