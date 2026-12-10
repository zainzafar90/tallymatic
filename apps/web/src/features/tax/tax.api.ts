import { requestJson } from '../../app/http-client';

export interface TaxOverviewDto {
  today: string;
  organization: { ntn: string | null; stn: string | null; fiscalMode: string };
  summary: {
    outputGst: number;
    inputGst: number;
    netGstPayable: number;
    adtPayable: number;
    fedPayable: number;
    whtPayable: number;
    whtPayableMinor: string;
    customerWhtReceivable: number;
  };
  regions: Array<{ id: string; code: string; name: string }>;
  rates: Array<{
    id: string;
    taxType: string;
    code: string;
    name: string;
    ratePct: number;
    additionalRatePct: number;
    appliesToNonFiler: boolean;
    printLabel: string | null;
    status: string;
  }>;
  outboxEvents: Array<{
    id: string;
    invoiceId: string;
    fiscalMode: string;
    status: string;
    fbrInvoiceNo: string | null;
    createdAt: string;
  }>;
  bankAccounts: Array<{ id: string; code: string; name: string }>;
}

export interface IrisAnnexH1Row {
  hsCode: string;
  productCode: string;
  productName: string;
  purchasedQty: number;
  soldQty: number;
  closingQty: number;
  soldTaxableValue: number;
  outputSalesTax: number;
}

export interface IrisAnnexJRow {
  supplierCode: string;
  supplierName: string;
  ntn: string;
  filerStatus: string;
  billCount: number;
  taxablePurchases: number;
  inputSalesTax: number;
  whtWithheld: number;
}

export function fetchTaxOverview(signal?: AbortSignal): Promise<TaxOverviewDto> {
  return requestJson<TaxOverviewDto>('/api/tax/overview', { signal });
}

export function annexPeriodQuery(month: string): string {
  const [year = 0, mon = 0] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();

  return `fromDate=${month}-01&toDate=${month}-${String(lastDay).padStart(2, '0')}`;
}

export function fetchIrisAnnexH1(month: string, signal?: AbortSignal): Promise<{ annex: string; rows: IrisAnnexH1Row[] }> {
  return requestJson<{ annex: string; rows: IrisAnnexH1Row[] }>(`/api/tax/iris/annex-h1?${annexPeriodQuery(month)}`, { signal });
}

export function fetchIrisAnnexJ(month: string, signal?: AbortSignal): Promise<{ annex: string; rows: IrisAnnexJRow[] }> {
  return requestJson<{ annex: string; rows: IrisAnnexJRow[] }>(`/api/tax/iris/annex-j?${annexPeriodQuery(month)}`, { signal });
}

export function postTaxRate(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>('/api/tax/rates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchTaxRate(id: string, payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>(`/api/tax/rates/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function postWhtRemittance(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean; payment: { voucherNo: string } }>('/api/tax/wht-payments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
