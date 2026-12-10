import { and, eq } from 'drizzle-orm';
import {
  accounts,
  accountSections,
  DEFAULT_COA_ACCOUNTS,
  type TezAccountTx,
} from '@tezaccount/db';

/* Provision missing default COA accounts */
export async function ensureDefaultCoaAccountsTx(
  tx: TezAccountTx,
  organizationId: string,
  requiredCodes: string[]
): Promise<Map<string, string>> {
  const existing = await tx
    .select({ id: accounts.id, code: accounts.code })
    .from(accounts)
    .where(eq(accounts.organizationId, organizationId));
  const codeMap = new Map(existing.map((row) => [row.code, row.id]));
  const missing = requiredCodes.filter((code) => !codeMap.has(code));

  if (missing.length === 0) {
    return codeMap;
  }

  const seedByCode = new Map(DEFAULT_COA_ACCOUNTS.map((acc) => [acc.code, acc]));
  const toCreate = missing
    .map((code) => seedByCode.get(code))
    .filter((acc): acc is NonNullable<typeof acc> => Boolean(acc));

  if (toCreate.length === 0) {
    return codeMap;
  }

  const secRows = await tx
    .select({ id: accountSections.id, code: accountSections.code })
    .from(accountSections)
    .where(eq(accountSections.organizationId, organizationId));
  const sectionMap = new Map(secRows.map((row) => [row.code, row.id]));

  for (const acc of toCreate) {
    let sectionId = sectionMap.get(acc.sectionCode);

    if (!sectionId) {
      const [createdSec] = await tx
        .insert(accountSections)
        .values({
          organizationId,
          code: acc.sectionCode,
          name: acc.sectionName,
          category: acc.category,
        })
        .onConflictDoNothing()
        .returning({ id: accountSections.id });

      if (createdSec) {
        sectionId = createdSec.id;
        sectionMap.set(acc.sectionCode, sectionId);
      } else {
        const [foundSec] = await tx
          .select({ id: accountSections.id })
          .from(accountSections)
          .where(and(eq(accountSections.organizationId, organizationId), eq(accountSections.code, acc.sectionCode)))
          .limit(1);

        if (foundSec) {
          sectionId = foundSec.id;
          sectionMap.set(acc.sectionCode, sectionId);
        }
      }
    }

    if (!sectionId) {
      continue;
    }

    const [inserted] = await tx
      .insert(accounts)
      .values({
        organizationId,
        sectionId,
        code: acc.code,
        name: acc.name,
        category: acc.category,
        isBankOrCash: Boolean(acc.isBankOrCash),
        isControlAccount: Boolean(acc.isControlAccount),
        isSystemAccount: Boolean(acc.isSystemAccount),
        allowOverdraft: Boolean(acc.allowOverdraft),
      })
      .onConflictDoNothing()
      .returning({ id: accounts.id, code: accounts.code });

    if (inserted) {
      codeMap.set(inserted.code, inserted.id);
    } else {
      const [foundAcct] = await tx
        .select({ id: accounts.id, code: accounts.code })
        .from(accounts)
        .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, acc.code)))
        .limit(1);

      if (foundAcct) {
        codeMap.set(foundAcct.code, foundAcct.id);
      }
    }
  }

  return codeMap;
}
