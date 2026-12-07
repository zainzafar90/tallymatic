export interface BankBalanceDto {
  id: string;
  code: string;
  name: string;
  sectionId: string;
  bankName: string | null;
  bankAccountNo: string | null;
  iban: string | null;
  allowPaymentReceipt: boolean;
  allowOverdraft: boolean;
  isSystemAccount: boolean;
  balanceMinor: string;
  balance: number;
}

export interface PdcDto {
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
  };
  bankAccounts: BankBalanceDto[];
  pdcs: PdcDto[];
  expenseAccounts: Array<{ id: string; code: string; name: string; category: string }>;
  customers: Array<{ id: string; name: string; linkedSupplierId: string | null }>;
  suppliers: Array<{ id: string; name: string; linkedCustomerId: string | null }>;
  businessUnits: Array<{ id: string; code: string; name: string }>;
}
