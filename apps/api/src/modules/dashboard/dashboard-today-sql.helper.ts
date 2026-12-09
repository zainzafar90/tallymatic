import { sql } from 'drizzle-orm';
import type { TallymaticTx } from '@tallymatic/db';

export async function queryDashboardTodaySqlTx(tx: TallymaticTx, organizationId: string, today: string, branchId?: string) {
  const branchSql = branchId ? sql`AND branch_id = ${branchId}::uuid` : sql``;
  const res = await tx.execute(sql`
    SELECT
      (SELECT COUNT(*)::int FROM sales_invoices
        WHERE organization_id = ${organizationId} AND doc_type = 'SI'
          AND invoice_date = ${today} AND status IN ('approved', 'partially_paid', 'paid') ${branchSql}) AS sales_count,
      (SELECT COALESCE(SUM(total_minor), 0)::text FROM sales_invoices
        WHERE organization_id = ${organizationId} AND doc_type = 'SI'
          AND invoice_date = ${today} AND status IN ('approved', 'partially_paid', 'paid') ${branchSql}) AS sales_minor,
      (SELECT COUNT(DISTINCT customer_id)::int FROM sales_invoices
        WHERE organization_id = ${organizationId} AND doc_type = 'SI'
          AND status IN ('approved', 'partially_paid') AND balance_due_minor > 0
          AND due_date < ${today} ${branchSql}) AS overdue_customers,
      (SELECT COUNT(*)::int FROM approval_requests
        WHERE organization_id = ${organizationId} AND status = 'pending') AS approvals
  `);
  const row = res.rows[0] as
    | { sales_count: number; sales_minor: string; overdue_customers: number; approvals: number }
    | undefined;

  return {
    todaySalesCount: row?.sales_count ?? 0,
    todaySalesMinor: BigInt(row?.sales_minor ?? '0'),
    overdueCustomersCount: row?.overdue_customers ?? 0,
    pendingApprovalsCount: row?.approvals ?? 0,
  };
}
