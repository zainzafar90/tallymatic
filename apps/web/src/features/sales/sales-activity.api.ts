import { requestJson } from '../../app/http-client';

export interface SalesReceiptsRegisterResponse {
  totalCollected: number;
  totalWht: number;
  receipts: Array<{
    id: string;
    voucherNo: string;
    docType: string;
    receiptDate: string;
    customerId: string;
    customerName: string;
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

export interface CustomerStatementResponse {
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
    voucherNo: string;
    debit: number;
    credit: number;
    balance: number;
  }>;
}

export function fetchSalesReceipts(): Promise<SalesReceiptsRegisterResponse> {
  return requestJson<SalesReceiptsRegisterResponse>('/api/sales/receipts');
}

export function fetchCustomerStatement(
  customerId: string,
  fromDate?: string,
  toDate?: string
): Promise<CustomerStatementResponse> {
  const qs = new URLSearchParams();

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<CustomerStatementResponse>(`/api/sales/customers/${encodeURIComponent(customerId)}/statement${suffix}`);
}
