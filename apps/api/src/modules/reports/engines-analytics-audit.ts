import { and, desc, eq, sql } from 'drizzle-orm';
import { reportTable } from './report-table.js';
import { resolveReportVariant } from '@tezaccount/shared';
import { auditLogs, orgMemberPolicies as policy, roles, users, type TezAccountTx } from '@tezaccount/db';
import type { AnalyticalPreset } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { analyticalCrosstab } from './analytical-crosstab.js';
import { documentPoints, orderPoints, settlementPoints } from './analytical-documents.query.js';
import { ledgerPoints } from './analytical-ledger.query.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

async function loadPoints(tx: TezAccountTx, req: ReportRunRequest, pivot: AnalyticalPreset, canViewBanks: boolean) {
  const { source } = pivot;

  if (source === 'salesOrders' || source === 'purchaseOrders') {
    return orderPoints(tx, req, pivot);
  }

  if (source === 'receipts' || source === 'payments') {
    return settlementPoints(tx, req, source === 'receipts');
  }

  if (source === 'trade') {
    return [...await documentPoints(tx, req, pivot, true), ...await documentPoints(tx, req, pivot, false)];
  }

  if (source === 'salesReceipts' || source === 'billsPayments') {
    const sales = source === 'salesReceipts';

    return [...await documentPoints(tx, req, pivot, sales), ...await settlementPoints(tx, req, sales)];
  }

  if (source === 'sales' || source === 'purchases') {
    return documentPoints(tx, req, pivot, source === 'sales');
  }

  return ledgerPoints(tx, req, pivot, canViewBanks);
}

export async function runAnalyticsAndAuditEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  pivot: AnalyticalPreset | undefined,
  canViewBanks: boolean
): Promise<ReportExecutionResult> {
  if (pivot) {
    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
    const period = req.year ? {
      ...req, fromDate: req.fromDate ?? req.year + '-01-01', toDate: req.toDate ?? req.year + '-12-31',
    } : req;

    return analyticalCrosstab(period, pivot, await loadPoints(tx, period, pivot, canViewBanks), baseDigits);
  }

  if (resolveReportVariant(req.engineId, req.presetName) === 'organization_users') {
    const members = await tx.select({
      name: users.name, role: roles.name, admin: policy.isOrgAdmin, fixedSaleRate: policy.fixedSaleRate, fixedDiscount: policy.fixedDiscount,
    }).from(policy)
      .innerJoin(users, eq(users.id, policy.userId))
      .innerJoin(roles, and(eq(roles.organizationId, req.organizationId), eq(roles.id, policy.roleId)))
      .where(eq(policy.organizationId, req.organizationId)).orderBy(users.name, policy.id);

    return reportTable(req, [
      { key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'admin', label: 'Organization Admin' },
      { key: 'fixedSaleRate', label: 'Fixed Sale Price' }, { key: 'fixedDiscount', label: 'Fixed Discount' },
    ], members.map(m => ({
      name: m.name, role: m.role, admin: m.admin ? 'Yes' : 'No',
      fixedSaleRate: m.fixedSaleRate ? 'Yes' : 'No', fixedDiscount: m.fixedDiscount ? 'Yes' : 'No',
    })), { count: members.length });
  }

  const logs = await tx.select({
    createdAt: auditLogs.createdAt, eventType: auditLogs.eventType, entityType: auditLogs.entityType,
    actorId: auditLogs.actorId, entityId: auditLogs.entityId,
  }).from(auditLogs).where(and(
    eq(auditLogs.organizationId, req.organizationId),
    req.fromDate ? sql`${auditLogs.createdAt} >= ${req.fromDate}::date::timestamp at time zone 'Asia/Karachi'` : undefined,
    req.toDate ? sql`${auditLogs.createdAt} < (${req.toDate}::date + 1)::timestamp at time zone 'Asia/Karachi'` : undefined
  )).orderBy(desc(auditLogs.createdAt), auditLogs.id);
  const rows = logs.map((l) => ({
    timestamp: l.createdAt.toISOString(),
    eventType: l.eventType,
    entityType: l.entityType,
    actor: l.actorId ?? 'system',
    entityId: l.entityId ?? '-',
  }));

  return {
    engineId: req.engineId,
    title: 'Audit Trail & User Access Logs',
    presetName: req.presetName ?? 'Log List Report',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'timestamp', label: 'Timestamp', type: 'string' },
      { key: 'eventType', label: 'Event', type: 'string' },
      { key: 'entityType', label: 'Entity', type: 'string' },
      { key: 'actor', label: 'Actor', type: 'string' },
      { key: 'entityId', label: 'Entity ID', type: 'string' },
    ],
    rows,
    totals: { events: rows.length },
  };
}
