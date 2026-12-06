import { requestJson } from '../../app/http-client';
import type { AccountingBasis, AccountingStatementsResponse } from './accounting.types';

export function fetchAccountingStatements(
  basis: AccountingBasis,
  businessUnitId?: string
): Promise<AccountingStatementsResponse> {
  const qs = new URLSearchParams({ basis });

  if (businessUnitId) {
    qs.set('businessUnitId', businessUnitId);
  }

  return requestJson<AccountingStatementsResponse>(`/api/accounting/statements?${qs.toString()}`);
}
