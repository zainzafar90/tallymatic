export type BankingViewMode = 'accounts' | 'payments' | 'receipts' | 'transfers' | 'contra' | 'reconcile' | 'cheques' | 'books';

export const VALID_VIEWS = new Set<string>(['accounts', 'payments', 'receipts', 'transfers', 'contra', 'reconcile', 'cheques', 'books']);

export const VIEW_TYPE_FILTER: Partial<Record<BankingViewMode, string[]>> = {
  payments: ['EP', 'VP', 'RSR'],
  receipts: ['ER', 'SR', 'RVP'],
  transfers: ['TRI', 'TRO', 'TR'],
  contra: ['CN', 'CONTRA'],
};

export const BANKING_TABS = ['accounts', 'payments', 'receipts', 'transfers', 'contra', 'reconcile', 'cheques'] as const satisfies readonly BankingViewMode[];
