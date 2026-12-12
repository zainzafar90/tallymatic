import { and, eq, gt } from 'drizzle-orm';
import { journalEntries, lettersOfCredit, type TezAccountTx } from '@tezaccount/db';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export async function lockLcForEventTx(tx: TezAccountTx, organizationId: string, lcId: string, date: string) {
  const [lc] = await tx.select().from(lettersOfCredit)
    .where(and(eq(lettersOfCredit.id, lcId), eq(lettersOfCredit.organizationId, organizationId))).for('update');

  if (!lc) {
    throw new NotFoundError('Letter of Credit not found');
  }

  if (date < lc.openDate) {
    throw new DomainError('The event cannot precede the opening date of the Letter of Credit', 400, 'LC_EVENT_DATE');
  }

  const [later] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(and(
    eq(journalEntries.organizationId, organizationId),
    eq(journalEntries.voucherType, 'LC'),
    eq(journalEntries.reference, lc.lcNumber),
    gt(journalEntries.entryDate, date)
  )).limit(1);

  if (later) {
    throw new DomainError('The event cannot precede a previous Letter of Credit posting', 400, 'LC_EVENT_DATE');
  }

  return lc;
}
