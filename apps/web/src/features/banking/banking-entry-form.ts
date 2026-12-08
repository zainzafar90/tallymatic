import type { BankingOverviewDto } from './banking.types';

export interface BankingEntryForm {
  direction: 'PDCR' | 'PDCP';
  customerId: string;
  supplierId: string;
  fromCode: string;
  toCode: string;
  offsetCode: string;
  amount: string;
  entryDate: string;
  chequeNumber: string;
  issuingBank: string;
  depositDate: string;
  memo: string;
}

export function buildInitialEntryForm(data: BankingOverviewDto): BankingEntryForm {
  return {
    direction: 'PDCR',
    customerId: data.customers[0]?.id ?? '',
    supplierId: data.suppliers[0]?.id ?? '',
    fromCode: data.bankAccounts[0]?.code ?? '',
    toCode: data.bankAccounts[1]?.code ?? data.bankAccounts[0]?.code ?? '',
    offsetCode: '',
    amount: '',
    entryDate: data.today,
    chequeNumber: '',
    issuingBank: 'Meezan Bank',
    depositDate: data.today,
    memo: '',
  };
}
