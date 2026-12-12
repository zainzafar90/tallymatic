import { quotationResponse } from '../governance/document-review.js';
import { reportProductFilterTx } from './report-product-filter.js';
import { groupDetailRows } from './report-groups.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  customers, products, purchaseOrderLines as pl, purchaseOrders as po, salesOrderLines as sl,
  salesOrders as so, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, documentReviewTypes, reportFilters, toMinor } from '@tezaccount/shared';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

async function loadOrderLines(tx: TezAccountTx, req: ReportRunRequest, type: string, variant: string, ageDate?: string) {
  const purchasing = type === 'PO';
  const header = purchasing ? po : so;
  const line = purchasing ? pl : sl;
  const date = purchasing ? po.orderDate : so.docDate;
  const number = purchasing ? po.poNumber : so.docNumber;
  const party = purchasing ? suppliers : customers;
  const partyId = purchasing ? po.supplierId : so.customerId;
  const orderId = purchasing ? pl.purchaseOrderId : sl.orderId;
  const orgId = req.organizationId;
  const approved = ['approved', 'partially_fulfilled', 'fulfilled'];
  const rejection = variant.includes('_rejected');
  const operational = ['approved', 'partially_dispatched', 'dispatched', 'partially_invoiced', 'completed', 'fulfilled'];
  const regularOrders = purchasing ? inArray(po.status, approved) : inArray(so.status, operational);
  const active = type === 'SQ' ? undefined : regularOrders;
  const defaultStatus = variant.endsWith('_by_status') ? undefined : active;
  const reviewType = documentReviewTypes[type as keyof typeof documentReviewTypes];
  const rejectionReason = rejection ? sql<string | null>`(
    SELECT notes FROM approval_requests WHERE organization_id = ${orgId} AND entity_id = ${header.id}
      AND entity_type = ${reviewType} AND status = 'rejected'
  )` : sql<null>`NULL`;

  const reason = rejection && type === 'SQ'
    ? sql<string | null>`coalesce(${rejectionReason}, ${quotationResponse(orgId, header.id)})` : rejectionReason;

  return tx.select({
    id: header.id, reason, date, docNumber: number, status: header.status, currency: header.currencyCode,
    code: products.code, product: products.name, account: party.accountNumber, partyId, party: party.businessName,
    ordered: purchasing ? pl.qtyOrderedBase : sl.qtyOrdered,
    fulfilled: purchasing ? pl.qtyReceivedBase : sl.qtyDispatched,
    billed: purchasing ? pl.qtyBilledBase : sl.qtyInvoiced,
    total: purchasing ? sql`round(${pl.qtyOrderedBase} * ${pl.unitCostMinor})`.mapWith(BigInt) : sl.lineTotalMinor,
  }).from(header)
    .innerJoin(line, and(eq(orderId, header.id), eq(line.organizationId, orgId)))
    .innerJoin(party, and(eq(party.id, partyId), eq(party.organizationId, orgId)))
    .innerJoin(products, and(eq(products.id, line.productId), eq(products.organizationId, orgId)))
    .where(and(
      eq(header.organizationId, orgId), purchasing ? undefined : eq(so.docType, type),
      ageDate ? and(lte(date, ageDate), inArray(header.status, [...reportFilters(req.engineId, variant).statuses])) : undefined,
      masterFieldFilter(party.customFields, req), reportPeriod(date, req), listNumberRange(number, req.numberFrom, req.numberTo),
      rejection ? inArray(header.status, [...reportFilters(req.engineId, variant).statuses]) : undefined,
      req.status ? eq(header.status, req.status) : undefined,
      req.status || rejection ? undefined : defaultStatus,
      req.partyId ? eq(partyId, req.partyId) : undefined,
      await reportProductFilterTx(tx, req),
      !purchasing && req.businessUnitId ? eq(sl.businessUnitId, req.businessUnitId) : undefined
    )).orderBy(desc(date), desc(header.createdAt), header.id, purchasing ? pl.id : sl.lineNo);
}

export async function runOrderReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const type = variant.slice(0, 2).toUpperCase();
  const quote = type === 'SQ';
  const rejection = variant.includes('_rejected');
  const ageDate = variant.endsWith('_aged_pending') ? todayIsoDate() : undefined;
  const lines = (await loadOrderLines(tx, req, type, variant, ageDate)).map(l => {
    const ordered = toMinor(l.ordered, 4);
    const fulfilled = toMinor(l.fulfilled, 4);
    const billed = toMinor(l.billed, 4);

    return {
      ...l, ordered, fulfilled, billed,
      open: !['pending_approval', 'rejected', 'voided', 'cancelled', 'draft'].includes(l.status) && ordered > fulfilled ? ordered - fulfilled : 0n,
      unbilled: fulfilled > billed ? fulfilled - billed : 0n,
    };
  }).filter(l => {
    if (variant.endsWith('_pending')) {
      return quote ? ['in_progress', 'accepted', 'awaiting_acceptance'].includes(l.status)
        : !['voided', 'cancelled', 'rejected', 'draft', 'pending_approval'].includes(l.status) && (l.open > 0n || l.unbilled > 0n);
    }

    if (variant.endsWith('_closed')) {
      return quote ? ['ordered', 'invoiced'].includes(l.status) : ['partially_fulfilled', 'completed', 'fulfilled'].includes(l.status) && !l.open && !l.unbilled;
    }

    if (variant.endsWith('_overbilled')) {
      return l.billed > l.ordered;
    }

    return true;
  });
  const amounts = [
    { key: 'currency', label: 'Currency' },
    { key: 'ordered', label: 'Ordered Qty', type: 'number' },
    ...(quote || rejection) ? [] : [
      { key: 'fulfilled', label: 'Dispatched/Recvd', type: 'number' },
      { key: 'billed', label: 'Billed Qty', type: 'number' },
      { key: 'open', label: 'Awaiting Fulfillment', type: 'number' },
      { key: 'unbilled', label: 'Unbilled Qty', type: 'number' },
    ] as const,
    { key: 'total', label: 'Amount', type: 'number' },
  ] as const;
  const scale = (currency: string) => CURRENCY_BY_CODE.get(currency.toUpperCase())?.minorDigits ?? 2;
  const metrics = (group: typeof lines) => ({
    ordered: sumMinor(group, l => l.ordered, 4), total: sumMinor(group, l => l.total, scale(group[0]?.currency ?? '')),
    ...(quote || rejection) ? {} : {
      fulfilled: sumMinor(group, l => l.fulfilled, 4), billed: sumMinor(group, l => l.billed, 4),
      open: sumMinor(group, l => l.open, 4), unbilled: sumMinor(group, l => l.unbilled, 4),
    },
  });
  const productColumns = [{ key: 'code', label: 'Code' }, { key: 'product', label: 'Product' }];
  const totals = { orders: new Set(lines.map(l => l.id)).size };
  const byStatus = variant.endsWith('_by_status');
  const byProduct = variant.endsWith('_products');
  const byParty = variant.endsWith('_by_customer') || variant.endsWith('_by_supplier');

  if (byStatus || byProduct || byParty) {
    const groups = groupRows(lines, l => {
      const dimension = byProduct ? l.code : l.partyId;

      return l.currency + (byStatus ? l.status : dimension);
    });
    const dimension = byStatus ? [{ key: 'status', label: 'Status' }] : [{ key: 'party', label: 'Party' }];
    const rows = groups.map(group => {
      const { code, product, party, status, currency } = group[0];
      const name = { [byStatus ? 'status' : 'party']: byStatus ? status : party };

      return {
        ...byProduct ? { code, product } : name, currency,
        count: new Set(group.map(l => l.id)).size, ...metrics(group),
      };
    });

    return reportTable(req, [
      ...byProduct ? productColumns : dimension, { key: 'count', label: 'Documents', type: 'number' }, ...amounts,
    ], rows, totals);
  }

  const header = variant.endsWith('_by_date') || variant.endsWith('_rejected');
  const ageColumns = ageDate ? [
    { key: 'ageDate', label: 'Age Calculated On' },
    { key: 'ageDays', label: 'Document Age (Days)', type: 'number' },
  ] as const : [];
  const groups = header ? groupRows(lines, l => l.id) : lines.map((l): [typeof l] => [l]);
  const rows = groups.map(group => {
    const { docNumber, date, party, code, product, currency, status } = group[0];

    return {
      type, docNumber, date, ...ageDate ? { ageDate, ageDays: (Date.parse(ageDate) - Date.parse(date)) / 86400000 } : {},
      party, ...header ? {} : { code, product },
      currency, ...metrics([...group]), status, ...rejection ? { reason: group[0].reason ?? '' } : {},
    };
  });

  return groupDetailRows(req, reportTable(req, [
    { key: 'type', label: 'Type' }, { key: 'docNumber', label: 'Document #' }, { key: 'date', label: 'Date' },
    ...ageColumns, { key: 'party', label: 'Party' }, ...header ? [] : productColumns, ...amounts,
    ...rejection ? [{ key: 'reason', label: 'Reason' }] : [],
    ageDate ? { key: 'status', label: 'Current Status' } : { key: 'status', label: 'Status' },
  ], rows, totals), groups, group => {
    const first = group[0];
    const code = req.groupBy === 'product' ? first.code : first.account;

    return {
      key: JSON.stringify([code, first.currency]), label: code + ' · ' + first.currency,
      amount: group.reduce((sum, l) => sum + l.total, 0n), scale: scale(first.currency),
    };
  });
}
