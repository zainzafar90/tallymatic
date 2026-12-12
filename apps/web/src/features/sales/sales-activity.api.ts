import { salesListQuery, type SalesListParams } from './sales-register-params';
import type { StatementLineItemDto } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import { partyDirectoryQuery, type DirectoryContact, type DirectoryParams } from '../masters/party-directory.api';

export interface SalesReceiptsQueryParams extends SalesListParams {
  paymentMode?: string;
  bankAccountId?: string;
}

export interface SalesReceiptsRegisterResponse {
  totalReceipts?: number;
  bankAccounts: Array<{ id: string; code: string; name: string }>;
  totalCollected: number;
  totalWht: number;
  receipts: Array<{
    id: string;
    voucherNo: string;
    docType: string;
    status?: string;
    receiptDate: string;
    customerId: string;
    customerName: string;
    customerPhone?: string;
    customerAccountNo: string;
    bankName: string;
    paymentMode: string;
    allocationMode: string;
    cashAmount: number;
    whtAmount: number;
    totalSettled: number;
    unallocated: number;
    reference: string;
    notes: string;
    allocatedInvoices: string[];
  }>;
}

export interface SalesCustomersResponse {
  totalCustomers: number;
  totalOpenBalance: number;
  customers: Array<DirectoryContact & {
    id: string;
    accountNumber: string;
    name: string;
    phone: string;
    termDays: number;
    creditLimit: number;
    openBalance: number;
    defaultDiscountPct: number;
  }>;
}

export interface CustomerStatementResponse {
  fromDate?: string | null;
  toDate?: string | null;
  detailed?: boolean;
  customer: { id: string; accountNumber: string; name: string; phone: string; creditLimit: number; termDays: number };
  broughtForward: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  openByUnit: Array<{ unitId: string; unitName: string; remaining: number }>;
  rows: Array<{
    date: string;
    docType: string;
    details: string;
    reference: string;
    notes?: string;
    voucherNo: string;
    debit: number;
    credit: number;
    balance: number;
    items?: StatementLineItemDto[];
  }>;
}

export function fetchSalesReceipts(params?: SalesReceiptsQueryParams, signal?: AbortSignal): Promise<SalesReceiptsRegisterResponse> {
  return requestJson<SalesReceiptsRegisterResponse>('/api/sales/receipts' + salesListQuery(params), { signal });
}

export function fetchSalesCustomers(params?: DirectoryParams, signal?: AbortSignal): Promise<SalesCustomersResponse> {
  return requestJson<SalesCustomersResponse>('/api/sales/customers' + partyDirectoryQuery(params), { signal });
}

export function fetchCustomerStatement(
  customerId: string,
  fromDate?: string,
  toDate?: string,
  detailed = false,
  signal?: AbortSignal
): Promise<CustomerStatementResponse> {
  const qs = new URLSearchParams();

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  if (detailed) {
    qs.set('detailed', '1');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<CustomerStatementResponse>(`/api/sales/customers/${encodeURIComponent(customerId)}/statement${suffix}`, { signal });
}
