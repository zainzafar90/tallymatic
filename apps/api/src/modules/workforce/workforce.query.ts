import { salespersonDocuments, signedTotal } from '../reports/salesperson.query.js';
import { asc, desc } from 'drizzle-orm';
import { computeTargetAttainmentPct } from '@tezaccount/accounting-core';
import {
  accounts,
  businessUnits,
  commissionPayouts,
  employees,
  salesTargets,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';

export async function getWorkforceOverview(db: TezAccountDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [empRows, targetRows, payoutRows, invRows, acctRows, unitRows] = await Promise.all([
        tx.select().from(employees).orderBy(asc(employees.code)),
        tx.select().from(salesTargets).orderBy(desc(salesTargets.startDate)),
        tx.select().from(commissionPayouts).orderBy(desc(commissionPayouts.createdAt)).limit(50),
        salespersonDocuments(tx, { organizationId }),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
      ]);
      const empById = new Map(empRows.map((e) => [e.id, e]));

      const targetSummaries = targetRows.map((t) => {
        const matching = invRows.filter(
          (i) => i.employeeId === t.employeeId && i.date >= t.startDate && i.date <= t.endDate
        );
        const actualRevenueMinor = matching.reduce(
          (sum, i) => sum + signedTotal(i),
          0n
        );
        const invoiceCount = matching.filter((i) => i.type === 'SI').length;

        return {
          id: t.id,
          employeeId: t.employeeId,
          employeeName: empById.get(t.employeeId)?.name ?? 'Employee',
          periodType: t.periodType,
          startDate: t.startDate,
          endDate: t.endDate,
          revenueTarget: minorToNumber(t.revenueTargetMinor),
          actualRevenue: minorToNumber(actualRevenueMinor),
          attainmentPct: computeTargetAttainmentPct(actualRevenueMinor, t.revenueTargetMinor),
          countTarget: t.countTarget,
          actualCount: invoiceCount,
          status: t.status,
        };
      });

      return {
        today: todayIsoDate(),
        employees: empRows.map((e) => ({
          id: e.id,
          code: e.code,
          name: e.name,
          email: e.email,
          phone: e.phone,
          commissionEligible: e.commissionEligible,
          commissionRatePct: e.commissionRateBps / 100,
          status: e.status,
        })),
        targets: targetSummaries,
        payouts: payoutRows.map((p) => ({
          id: p.id,
          voucherNo: p.voucherNo,
          employeeName: empById.get(p.employeeId)?.name ?? 'Employee',
          periodStart: p.periodStart,
          periodEnd: p.periodEnd,
          salesBasis: minorToNumber(p.salesBasisMinor),
          commissionRatePct: p.commissionRateBps / 100,
          commission: minorToNumber(p.commissionMinor),
          taxBasis: p.taxBasis,
          status: p.status,
          paidDate: p.paidDate,
        })),
        bankAccounts: acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => ({ code: a.code, name: a.name })),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
