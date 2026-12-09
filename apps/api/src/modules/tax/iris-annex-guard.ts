import { sql } from 'drizzle-orm';
import type { TallymaticTx } from '@tallymatic/db';
import { DomainError } from '../../infra/errors.js';

export type IrisAnnexKind = 'H1' | 'J';

export async function assertIrisAnnexAllowedTx(
  tx: TallymaticTx,
  kind: IrisAnnexKind,
  opts?: { fromDate?: string; toDate?: string }
): Promise<void> {
  if (!opts?.fromDate || !opts.toDate) {
    throw new DomainError('Pick a period (from and to date) for this annex', 400, 'ANNEX_PERIOD_REQUIRED');
  }

  const rows = await tx.execute<{ ntn: string | null; stn: string | null }>(
    sql`SELECT ntn, stn FROM organizations WHERE id = current_setting('app.current_org_id')::uuid`
  );
  const org = rows.rows[0];
  const registration = kind === 'H1' ? org?.stn : org?.ntn;

  if (!registration?.trim()) {
    throw new DomainError(
      kind === 'H1' ? 'Add your STRN in company settings before running Annex H1' : 'Add your NTN in company settings before running Annex J',
      400,
      kind === 'H1' ? 'ANNEX_STRN_REQUIRED' : 'ANNEX_NTN_REQUIRED'
    );
  }
}
