import type { BankingDrawerMode } from './banking-action-drawer';
import type { BankingOverviewDto } from './banking.types';

export interface BankingEntryForm {
  direction: 'PDCR' | 'PDCP';
  customerId: string;
  supplierId: string;
  fromCode: string;
  toCode: string;
  offsetCode: string;
  amount: string;
  exchangeRate: string;
  entryDate: string;
  chequeNumber: string;
  issuingBank: string;
  depositDate: string;
  memo: string;
}

export function buildInitialEntryForm(data: Pick<BankingOverviewDto, 'today'>): BankingEntryForm {
  return {
    direction: 'PDCR',
    customerId: '',
    supplierId: '',
    fromCode: '',
    toCode: '',
    offsetCode: '',
    amount: '',
    exchangeRate: '',
    entryDate: data.today,
    chequeNumber: '',
    issuingBank: 'Meezan Bank',
    depositDate: data.today,
    memo: '',
  };
}

export function isEntryFormComplete(mode: BankingDrawerMode, form: BankingEntryForm): boolean {
  const hasAmount = form.amount.trim() !== '';

  if (mode === 'contra') {
    return hasAmount && Boolean(form.customerId && form.supplierId);
  }

  if (mode === 'transfer') {
    return hasAmount && Boolean(form.fromCode && form.toCode) && form.fromCode !== form.toCode;
  }

  if (mode === 'pdc') {
    return hasAmount && Boolean(form.fromCode && (form.direction === 'PDCR' ? form.customerId : form.supplierId));
  }

  return hasAmount && Boolean(form.fromCode && form.offsetCode);
}
