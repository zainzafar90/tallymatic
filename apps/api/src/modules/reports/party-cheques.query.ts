import { and, desc, eq, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { auditLogs as audit, postDatedCheques as pdc, salesReceipts, supplierPayments, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber, statementDirections } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

type Party = { id: string; role: 'customer' | 'supplier' };

async function pendingAmounts(tx: TezAccountTx, org: string, cutoff: string | undefined, roles: string[]) {
  const end = sql`(${cutoff}::date + 1)::timestamp at time zone 'Asia/Karachi'`;
  const historical = cutoff && cutoff < todayIsoDate();
  const state = sql<string>`coalesce(${audit.diffJson}->>'to', ${audit.diffJson}->>'status')`;
  const snapshots = tx.selectDistinctOn([audit.entityId], { id: audit.entityId, status: state.as('recorded_status') })
    .from(audit).where(and(
      eq(audit.organizationId, org), eq(audit.entityType, 'post_dated_cheque'),
      lt(audit.createdAt, end), sql`${state} is not null`
    )).orderBy(audit.entityId, desc(audit.createdAt), desc(audit.id)).as('snapshots');
  const query = tx.select({
    role: pdc.partyType, id: pdc.partyId, amount: sql`sum(${pdc.amountMinor})`.mapWith(BigInt),
  }).from(pdc);

  if (historical) {
    query.innerJoin(snapshots, eq(snapshots.id, pdc.id))
      .leftJoin(salesReceipts, and(
        eq(salesReceipts.organizationId, org), eq(pdc.direction, 'PDCR'),
        eq(salesReceipts.id, pdc.clearedSettlementId), lte(salesReceipts.receiptDate, cutoff)
      )).leftJoin(supplierPayments, and(
        eq(supplierPayments.organizationId, org), eq(pdc.direction, 'PDCP'),
        eq(supplierPayments.id, pdc.clearedSettlementId), lte(supplierPayments.paymentDate, cutoff)
      ));
  }

  return query.where(and(
    eq(pdc.organizationId, org), inArray(pdc.partyType, roles),
    historical ? and(lt(pdc.createdAt, end), isNull(salesReceipts.id), isNull(supplierPayments.id)) : undefined,
    historical ? inArray(snapshots.status, ['received', 'presented']) : inArray(pdc.status, ['received', 'presented'])
  )).groupBy(pdc.partyType, pdc.partyId);
}

export async function partyCheques(tx: TezAccountTx, req: ReportRunRequest, variant: string, digits: number) {
  const columns: ReportExecutionResult['columns'] = [];
  const roles: string[] = [];
  const { incoming, outgoing } = statementDirections(variant, req.accountRole);

  if (req.includePdc && incoming) {
    columns.push({ key: 'pdcIn', label: 'Pending PDCs In', type: 'number' });
    roles.push('customer');
  }

  if (req.includePdc && outgoing) {
    columns.push({ key: 'pdcOut', label: 'Pending PDCs Out', type: 'number' });
    roles.push('supplier');
  }

  const rows = roles.length ? await pendingAmounts(tx, req.organizationId, req.toDate, roles) : [];
  const amounts = new Map(rows.map(r => [r.role + r.id, r.amount]));

  function values(members: Party[]) {
    const result: Record<string, number> = {};

    for (const role of roles) {
      const total = members.reduce((sum, p) => sum + (p.role === role ? amounts.get(role + p.id) ?? 0n : 0n), 0n);

      result[role === 'customer' ? 'pdcIn' : 'pdcOut'] = minorToNumber(total, digits);
    }

    return result;
  }

  return { columns, values };
}
