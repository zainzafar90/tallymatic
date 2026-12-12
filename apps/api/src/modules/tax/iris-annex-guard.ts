import { sql } from 'drizzle-orm';
import type { TezAccountTx } from '@tezaccount/db';
import { CURRENCY_BY_CODE } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';

export type IrisAnnexKind = 'H1' | 'J';

export async function assertIrisAnnexAllowedTx(
  tx: TezAccountTx,
  kind: IrisAnnexKind,
  opts?: { fromDate?: string; toDate?: string }
) {
  if (!opts?.fromDate || !opts.toDate) {
    throw new DomainError('Pick a period (from and to date) for this annex', 400, 'ANNEX_PERIOD_REQUIRED');
  }

  const rows = await tx.execute<{ id: string; currency: string; ntn: string | null; stn: string | null }>(
    sql`SELECT id, base_currency AS currency, ntn, stn FROM organizations WHERE id = current_setting('app.current_org_id')::uuid`
  );
  const org = rows.rows[0];
  const registration = kind === 'H1' ? org?.stn : org?.ntn;

  if (!org || !registration?.trim()) {
    throw new DomainError(
      kind === 'H1' ? 'Add your STRN in company settings before running Annex H1' : 'Add your NTN in company settings before running Annex J',
      400,
      kind === 'H1' ? 'ANNEX_STRN_REQUIRED' : 'ANNEX_NTN_REQUIRED'
    );
  }

  const baseDigits = CURRENCY_BY_CODE.get(org.currency.toUpperCase())?.minorDigits ?? 2;

  return { organizationId: org.id, baseDigits, fromDate: opts.fromDate, toDate: opts.toDate };
}
