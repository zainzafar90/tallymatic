export const CASH_ACCOUNT_CODE = '230901';

export function resolvePayAccount(mode: string, bankCode: string): string {
  return mode === 'cash' ? CASH_ACCOUNT_CODE : bankCode;
}

export function bankOnlyAccounts<T extends { code: string }>(accounts: T[]): T[] {
  return accounts.filter((a) => a.code !== CASH_ACCOUNT_CODE);
}
