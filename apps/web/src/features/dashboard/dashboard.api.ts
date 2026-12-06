import { requestJson } from '../../app/http-client';

export interface AgingSummary {
  current: number;
  d1To30: number;
  d31To60: number;
  d61To90: number;
  d90Plus: number;
  total: number;
}

export interface DashboardOverviewResponse {
  today: string;
  roleView: string;
  orgName: string;
  baseCurrency: string;
  fiscalMode: string;
  kpis: {
    cashAndBank: number;
    receivablesOpen: number;
    payablesOpenBills: number;
    netCreditorsGl: number;
    stockValuation: number;
    revenue: number;
    expenses: number;
    netProfit: number;
    trialBalanceBalanced: boolean;
    trialBalanceTotal: number;
    atRiskLots: number;
    lowStockCount: number;
    pendingPdcr: number;
    pendingPdcp: number;
    openOrdersCount: number;
    openClaimsCount: number;
  };
  aging: { receivables: AgingSummary; payables: AgingSummary };
  bankBalances: Array<{ code: string; name: string; balance: number }>;
  unitSummary: Array<{ id: string; code: string; name: string; collected: number; receivable: number }>;
  topOverdueDebtors: Array<{ invoiceNumber: string; customerName: string; dueDate: string; balanceDue: number }>;
  topOpenBills: Array<{ billNumber: string; supplierName: string; dueDate: string; balanceDue: number }>;
}

export function fetchDashboardOverview(role: string): Promise<DashboardOverviewResponse> {
  return requestJson<DashboardOverviewResponse>(`/api/dashboard/overview?role=${encodeURIComponent(role)}`);
}
