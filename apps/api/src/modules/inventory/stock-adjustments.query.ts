import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { journalEntries, journalLines, products, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { sumFilteredDebit } from '../ledger/journal-filter.helper.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export interface StockAdjustmentListOptions {
  limit?: number;
  offset?: number;
  q?: string;
  direction?: 'in' | 'out';
}

type Actor = { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> };

function voucherTypesFor(direction?: 'in' | 'out'): string[] {
  if (direction === 'in') {
    return ['ADI'];
  }

  return direction === 'out' ? ['ADO'] : ['ADI', 'ADO'];
}

function adjustmentFilter(organizationId: string, opts?: StockAdjustmentListOptions) {
  const clauses = [eq(journalEntries.organizationId, organizationId), inArray(journalEntries.voucherType, voucherTypesFor(opts?.direction))];
  const needle = opts?.q?.trim().toLowerCase();

  if (needle) {
    const esc = `%${escapeLikeToken(needle)}%`;
    const prodMatch = sql`EXISTS (SELECT 1 FROM journal_lines jl JOIN products p ON p.id = jl.product_id WHERE jl.journal_entry_id = ${journalEntries.id} AND (LOWER(p.name) LIKE ${esc} ESCAPE '\\' OR LOWER(p.code) LIKE ${esc} ESCAPE '\\'))`;

    clauses.push(
      sql`(LOWER(${journalEntries.voucherNo}) LIKE ${esc} ESCAPE '\\' OR LOWER(COALESCE(${journalEntries.reference}, '')) LIKE ${esc} ESCAPE '\\' OR ${prodMatch})`
    );
  }

  return and(...clauses);
}

export async function listStockAdjustments(db: TallymaticDb, organizationId: string, actor?: Actor, opts?: StockAdjustmentListOptions) {
  const where = adjustmentFilter(organizationId, opts);
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 500);
  const offset = Math.max(opts?.offset ?? 0, 0);

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [entries, [countRow], hideCost] = await Promise.all([
        tx
          .select()
          .from(journalEntries)
          .where(where)
          .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt), desc(journalEntries.id))
          .limit(limit)
          .offset(offset),
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(journalEntries).where(where),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);
      const entryIds = entries.map((e) => e.id);
      const [lines, totalValue] = await Promise.all([
        entryIds.length > 0 ? tx.select().from(journalLines).where(inArray(journalLines.journalEntryId, entryIds)) : Promise.resolve([]),
        hideCost ? Promise.resolve(null) : sumFilteredDebit(tx, where),
      ]);
      const productIds = [...new Set(lines.map((l) => l.productId).filter((id): id is string => Boolean(id)))];
      const prodRows = productIds.length > 0
        ? await tx.select({ id: products.id, code: products.code, name: products.name }).from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds)))
        : [];
      const prodById = new Map(prodRows.map((p) => [p.id, p]));
      const byEntry = new Map<string, { valueMinor: bigint; productId: string | null }>();

      for (const line of lines) {
        const cur = byEntry.get(line.journalEntryId) ?? { valueMinor: 0n, productId: null };

        cur.valueMinor += line.debitBaseMinor;
        cur.productId = cur.productId ?? line.productId;
        byEntry.set(line.journalEntryId, cur);
      }

      return {
        hideCostAndMargin: hideCost,
        totalAdjustments: countRow?.cnt ?? entries.length,
        filteredTotalValue: totalValue === null ? null : minorToNumber(totalValue),
        adjustments: entries.map((e) => {
          const agg = byEntry.get(e.id);
          const prod = agg?.productId ? prodById.get(agg.productId) : null;

          return {
            id: e.id,
            voucherNo: e.voucherNo,
            direction: e.voucherType === 'ADI' ? 'in' : 'out',
            date: e.entryDate,
            productName: prod ? `${prod.code} · ${prod.name}` : 'Stock Adjustment',
            reference: e.reference ?? e.memo ?? '',
            value: hideCost ? null : minorToNumber(agg?.valueMinor ?? 0n),
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
