export type AccountingBasis = 'accrual' | 'cash';

export interface TrialBalanceRowItem {
  accountCode: string;
  accountName: string;
  category: string;
  grossDebit: number;
  grossCredit: number;
  netDebit: number;
  netCredit: number;
}

export interface NominalActivityRowItem {
  entryId: string;
  voucherType: string;
  voucherNo: string;
  date: string;
  reference: string;
  accountCode: string;
  accountName: string;
  businessUnitName: string;
  description: string;
  debit: number;
  credit: number;
}

export interface ClearingLogItem {
  id: string;
  date: string;
  reason: string;
  fromLabel: string;
  toUnitId: string | null;
  toUnitName: string;
  amount: number;
  reference: string;
}

export interface AccountingStatementsResponse {
  basis: AccountingBasis;
  businessUnitId: string | null;
  trialBalance: {
    isBalanced: boolean;
    totalGrossDebit: number;
    totalGrossCredit: number;
    totalClosingDebit: number;
    totalClosingCredit: number;
    rows: TrialBalanceRowItem[];
  };
  profitAndLoss: {
    revenue: number;
    costOfSales: number;
    grossProfit: number;
    operatingExpenses: number;
    netProfit: number;
    lines: Array<{ accountCode: string; accountName: string; category: string; amount: number }>;
  };
  nominalActivityCount: number;
  nominalRows: NominalActivityRowItem[];
  coaCount: number;
  clearings: ClearingLogItem[];
  auditEvents: Array<{
    id: string;
    timestamp: string;
    actor: string;
    eventType: string;
    entity: string;
    summary: string;
  }>;
}
