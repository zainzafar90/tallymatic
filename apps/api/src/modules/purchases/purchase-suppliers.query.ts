import { and, asc, eq, inArray } from 'drizzle-orm';
import { suppliers, type TezAccountTx } from '@tezaccount/db';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';

export async function purchaseSuppliersTx(
  tx: TezAccountTx,
  organizationId: string,
  showBalances: boolean,
  pageIds?: string[]
) {
  const ids = pageIds && [...new Set(pageIds)];
  const supRows = await tx.select({
    id: suppliers.id, accountNumber: suppliers.accountNumber, businessName: suppliers.businessName,
    phone: suppliers.phone, termDays: suppliers.termDays, status: suppliers.status,
    defaultSupplierWarrantyDays: suppliers.defaultSupplierWarrantyDays,
  }).from(suppliers)
    .where(and(eq(suppliers.organizationId, organizationId), ids && inArray(suppliers.id, ids)))
    .orderBy(asc(suppliers.businessName), asc(suppliers.id));
  const payableBySup = showBalances && supRows.length
    ? await queryPartyBalancesAsOfTx(tx, organizationId, 'supplier', undefined, ids)
    : new Map<string, bigint>();

  return { supRows, payableBySup };
}
