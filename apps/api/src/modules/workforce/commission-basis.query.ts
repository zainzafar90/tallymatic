import { and, asc, eq, gte, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { claims, salesInvoices as i, type TezAccountTx } from '@tezaccount/db';
import type { AccrueCommissionInput } from '@tezaccount/shared';
import { creditedInvoiceId, postedSaleStatuses } from './sales-credit-attribution.js';

interface BasisPeriod {
  periodStart?: string;
  periodEnd?: string;
  accrualDate: string;
  employeeId?: string;
}

export async function netCommissionSales(tx: TezAccountTx, org: string, req: BasisPeriod, lock = false) {
  const query = tx.select({
    id: i.id, date: i.invoiceDate, employee: i.salespersonId, total: i.totalMinor, tax: i.taxMinor,
  }).from(i).where(and(
    eq(i.organizationId, org), eq(i.origin, 'transaction'), eq(i.docType, 'SI'),
    req.employeeId ? eq(i.salespersonId, req.employeeId) : isNotNull(i.salespersonId), inArray(i.status, postedSaleStatuses),
    req.periodStart ? gte(i.invoiceDate, req.periodStart) : undefined,
    req.periodEnd ? lte(i.invoiceDate, req.periodEnd) : undefined, lte(i.invoiceDate, req.accrualDate)
  )).orderBy(asc(i.id));
  const sales = await (lock ? query.for('update') : query);
  const amounts = new Map(sales.map(row => [row.id, row]));
  const ids = [...amounts.keys()];

  if (ids.length) {
    const included = sql`any(${sql.param(ids)}::uuid[])`;
    const credits = await tx.select({
      source: creditedInvoiceId, total: i.totalMinor, tax: i.taxMinor,
    }).from(i).where(and(
      eq(i.organizationId, org), eq(i.docType, 'SC'), inArray(i.status, postedSaleStatuses),
      lte(i.invoiceDate, req.accrualDate), sql`${creditedInvoiceId} = ${included}`
    ));

    for (const credit of credits) {
      const sale = credit.source && amounts.get(credit.source);

      if (sale) {
        sale.total -= credit.total;
        sale.tax -= credit.tax;
      }
    }

    const allowances = await tx.select({ id: claims.sourceInvoiceId, amount: claims.approvedAmountMinor }).from(claims)
      .where(and(eq(claims.organizationId, org), ne(claims.claimStatus, 'rejected'),
        isNotNull(claims.journalEntryId), ne(claims.resolution, 'direct_swap'), lte(claims.claimDate, req.accrualDate),
        sql`${claims.sourceInvoiceId} = ${included}`));
    const approved = new Map<string, bigint>();

    for (const row of allowances) {
      if (row.id) {
        approved.set(row.id, (approved.get(row.id) ?? 0n) + row.amount);
      }
    }

    for (const [id, allowance] of approved) {
      const sale = amounts.get(id);

      if (sale && sale.total > 0n) {
        const remaining = sale.total > allowance ? sale.total - allowance : 0n;

        sale.tax = sale.tax * remaining / sale.total;
        sale.total = remaining;
      }
    }
  }

  return sales;
}

export async function commissionBasisTx(tx: TezAccountTx, org: string, req: AccrueCommissionInput) {
  const sales = await netCommissionSales(tx, org, req, true);

  return commissionBasis(sales);
}

export function commissionBasis(sales: { total: bigint; tax: bigint }[]) {
  const total = sales.reduce((sum, row) => sum + row.total, 0n);
  const taxMinor = sales.reduce((sum, row) => sum + row.tax, 0n);

  return { subtotalMinor: total - taxMinor, discountMinor: 0n, taxMinor };
}
