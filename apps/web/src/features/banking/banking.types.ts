export interface BankBalanceDto {
  id: string;
  code: string;
  name: string;
  currencyCode?: string;
  sectionId: string;
  bankName: string | null;
  bankAccountNo: string | null;
  iban: string | null;
  allowPaymentReceipt: boolean;
  allowOverdraft: boolean;
  isSystemAccount: boolean;
  lastReconciledDate?: string | null;
  balanceTxnMinor?: string;
  balanceTxn?: number;
  balanceMinor: string;
  balance: number;
}

export interface PdcDto {
  printable: boolean;
  id: string;
  direction: 'PDCR' | 'PDCP';
  partyType: 'customer' | 'supplier';
  partyId: string;
  partyName: string;
  bankAccountCode: string;
  bankAccountName: string;
  issuingBankName: string;
  chequeNumber: string;
  chequeDate: string;
  depositDate: string;
  amountMinor: string;
  amount: number;
  status: string;
  clearedSettlementId: string | null;
}

export interface BankingOverviewDto {
  today: string;
  bankSectionId: string | null;
  nextBankCode: string;
  summary: {
    totalCashAndBank: number;
    openReceivablePdcs: number;
    openPayablePdcs: number;
    pendingPdcCount: number;
    fxBalances?: Array<{ currencyCode: string; totalTxn: number; totalBase: number }>;
  };
  bankAccounts: BankBalanceDto[];
  pdcs: PdcDto[];
  expenseAccounts: Array<{ id: string; code: string; name: string; category: string }>;
  defaults: { cashAccountCode: string | null; generalExpenseCode: string | null };
  customers: Array<{ id: string; name: string; linkedSupplierId: string | null }>;
  suppliers: Array<{ id: string; name: string; linkedCustomerId: string | null }>;
  businessUnits: Array<{ id: string; code: string; name: string }>;
}

export interface BankActivityRowDto {
  id: string;
  entryDate: string;
  bankAccountId: string;
  bankAccountName: string;
  currencyCode?: string;
  voucherType: string;
  typeLabel: string;
  voucherNo: string;
  reference: string;
  description: string;
  moneyInTxn?: number;
  moneyOutTxn?: number;
  moneyIn: number;
  moneyOut: number;
}

export interface BankLedgerDto {
  account: {
    id: string;
    code: string;
    name: string;
    currencyCode?: string;
    bankName: string | null;
    bankAccountNo: string | null;
    iban: string | null;
  };
  openingBalance: number;
  totalRows: number;
  truncated: boolean;
  closingBalance: number;
  endingBalance: number;
  totalMoneyIn: number;
  totalMoneyOut: number;
  rows: Array<{
    id: string;
    entryDate: string;
    voucherType: string;
    typeLabel: string;
    voucherNo: string;
    reference: string;
    description: string;
    moneyIn: number;
    moneyOut: number;
    runningBalance: number;
  }>;
}

export interface BankReconciliationWorkspaceDto {
  asOfDate: string;
  account: { id: string; code: string; name: string; currencyCode?: string };
  bookBalance: number;
  priorReconciledBalance: number;
  priorReconciledMinor: string;
  bookMinor: string;
  minorDigits: number;
  unreconciledLines: Array<{
    id: string;
    entryDate: string;
    voucherType: string;
    typeLabel: string;
    voucherNo: string;
    reference: string;
    description: string;
    moneyIn: number;
    moneyOut: number;
    netAmount: number;
    netMinor: string;
    moneyInMinor: string;
    moneyOutMinor: string;
  }>;
  history: Array<{
    id: string;
    statementDate: string;
    statementBalance: number;
    statementMinor: string;
    differenceMinor: string;
    bookBalance: number;
    difference: number;
    matchedCount: number;
  }>;
}

export interface ExpenseFormDto {
  today: string;
  paymentAccounts: Array<{ code: string; name: string }>;
  expenseAccounts: Array<{ code: string; name: string; category: string }>;
  defaults: { cashAccountCode: string | null };
}
