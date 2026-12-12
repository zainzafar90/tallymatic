import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import {
  customers, fulfillmentNotes as note, goodsReceiptLines as gr, products,
  purchaseBillAllocations as alloc, purchaseOrderLines as pl, purchaseOrders, salesOrders, supplierBills, suppliers, warehouses, type TezAccountTx,
} from '@tezaccount/db';
import { resolveReportVariant, toMinor } from '@tezaccount/shared';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { runOrderReport } from './order-report.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

async function loadNoteLines(tx: TezAccountTx, req: ReportRunRequest, receipt: boolean) {
  const party = receipt ? suppliers : customers;
  const org = req.organizationId;
  const header = {
    id: note.id, docNumber: note.docNumber, date: note.docDate, partyId: note.partyId, party: party.businessName,
    locationId: note.warehouseId, location: warehouses.name, status: note.status, notes: note.notes,
    code: products.code, product: products.name, productId: products.id,
  };
  const partyJoin = and(eq(party.organizationId, org), eq(party.id, note.partyId));
  const locationJoin = and(eq(warehouses.organizationId, org), eq(warehouses.id, note.warehouseId));
  const where = and(
    eq(note.organizationId, org), eq(note.docType, receipt ? 'GRN' : 'GDN'),
    eq(note.partyType, receipt ? 'supplier' : 'customer'), reportPeriod(note.docDate, req),
    listNumberRange(note.docNumber, req.numberFrom, req.numberTo),
    req.partyId ? eq(note.partyId, req.partyId) : undefined,
    req.status ? eq(note.status, req.status) : undefined,
    req.warehouseId ? eq(note.warehouseId, req.warehouseId) : undefined,
    req.productId ? eq(products.id, req.productId) : undefined
  );
  const order = [desc(note.docDate), desc(note.createdAt), note.id];

  if (!receipt) {
    const items = sql`lateral jsonb_array_elements(case when jsonb_typeof(${note.linesJson}) = 'array'
      then ${note.linesJson} else '[]'::jsonb end) with ordinality as item(data, seq)`;

    return tx.select({
      ...header, source: salesOrders.docNumber, qty: sql<string>`item.data->>'qty'`,
      billed: sql<string>`case when ${note.linkedInvoiceId} is null then '0' else item.data->>'qty' end`,
    }).from(note).innerJoin(party, partyJoin).leftJoin(warehouses, locationJoin)
      .leftJoin(salesOrders, and(eq(salesOrders.organizationId, org), eq(salesOrders.id, note.sourceOrderId)))
      .leftJoin(items, sql`true`)
      .leftJoin(products, and(eq(products.organizationId, org), sql`${products.id}::text = item.data->>'productId'`))
      .where(where).orderBy(...order, sql`item.seq`);
  }

  const billed = tx.select({
    lineId: alloc.receiptLineId, qty: sql<string>`sum(${alloc.qtyBase})::text`.as('billed_qty'),
  }).from(alloc).innerJoin(supplierBills, and(eq(supplierBills.organizationId, org), eq(supplierBills.id, alloc.billId)))
    .where(and(eq(alloc.organizationId, org), notInArray(supplierBills.status, ['draft', 'pending_approval', 'voided'])))
    .groupBy(alloc.receiptLineId).as('billed');

  return tx.select({
    ...header, source: purchaseOrders.poNumber, qty: gr.qtyBase, billed: billed.qty,
  }).from(note).innerJoin(party, partyJoin).leftJoin(warehouses, locationJoin)
    .leftJoin(purchaseOrders, and(eq(purchaseOrders.organizationId, org), eq(purchaseOrders.id, note.sourceOrderId)))
    .leftJoin(gr, and(eq(gr.organizationId, org), eq(gr.receiptId, note.id)))
    .leftJoin(pl, and(eq(pl.organizationId, org), eq(pl.id, gr.orderLineId)))
    .leftJoin(products, and(eq(products.organizationId, org), eq(products.id, pl.productId)))
    .leftJoin(billed, eq(billed.lineId, gr.id))
    .where(where).orderBy(...order, gr.id);
}

export async function runOrdersAndFulfillmentEngine(
  tx: TezAccountTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (req.engineId === 'order_pipeline') {
    return runOrderReport(tx, req, variant);
  }

  const receipt = variant.startsWith('grn_');
  const type = receipt ? 'GRN' : 'GDN';
  const byParty = variant.endsWith('_party') || variant.endsWith('_party_products');
  const byLocation = variant.endsWith('_location') || variant.endsWith('_location_products');
  const byProduct = variant.endsWith('_products') || byLocation;
  const grouped = byProduct || byParty;
  const detail = variant.endsWith('_detail');
  const pending = variant.includes('_pending');
  const includeSource = pending || detail || variant === 'grn_by_date';
  const source = await loadNoteLines(tx, req, receipt);
  const lines = source.map(l => {
    const active = !['cancelled', 'voided'].includes(l.status);
    const qty = l.qty && /^\d+(\.\d+)?$/.test(l.qty) ? toMinor(l.qty, 4) : 0n;
    const billed = l.billed && /^\d+(\.\d+)?$/.test(l.billed) ? toMinor(l.billed, 4) : 0n;

    return { ...l, active, qty, billed, open: active && qty > billed ? qty - billed : 0n };
  }).filter(l => (!pending || l.open > 0n) && (!grouped || l.active) && (!(detail || grouped) || l.productId));
  const totals = { notes: new Set(lines.map(l => l.id)).size };
  const quantities = [
    { key: 'qty', label: 'Qty', type: 'number' }, { key: 'billed', label: 'Billed Qty', type: 'number' },
    { key: 'open', label: 'Unbilled Qty', type: 'number' },
  ] as const;
  const metrics = (group: typeof lines) => ({
    qty: sumMinor(group, l => l.qty, 4), billed: sumMinor(group, l => l.billed, 4), open: sumMinor(group, l => l.open, 4),
  });
  const party = { key: 'party', label: 'Party' };
  const location = { key: 'location', label: 'Location' };
  const product = [{ key: 'code', label: 'Code' }, { key: 'product', label: 'Product' }];

  if (grouped) {
    const groups = groupRows(lines, l => [byParty && l.partyId, byLocation && l.locationId, byProduct && l.productId].join('/'));
    const rows = groups.map(group => ({
      ...byParty ? { party: group[0].party } : {},
      ...byLocation ? { location: group[0].location } : {},
      ...byProduct ? { code: group[0].code, product: group[0].product } : {},
      count: new Set(group.map(l => l.id)).size, ...metrics(group),
    }));

    return reportTable(req, [
      ...byParty ? [party] : [], ...byLocation ? [location] : [], ...byProduct ? product : [],
      { key: 'count', label: 'Notes', type: 'number' }, ...quantities,
    ], rows, totals);
  }

  if (variant === 'grn_register') {
    lines.sort((a, b) => a.party.localeCompare(b.party) || a.partyId.localeCompare(b.partyId));
  }

  const groups = detail ? lines.map(l => [l] as const) : groupRows(lines, l => l.id);
  const rows = groups.map(group => {
    const l = group[0];

    return {
      type, docNumber: l.docNumber, date: l.date, party: l.party, location: l.location,
      ...includeSource ? { source: l.source } : {},
      ...detail ? { code: l.code, product: l.product } : { notes: l.notes ?? '' },
      ...metrics([...group]), status: l.status,
    };
  });
  const result = reportTable(req, [
    { key: 'type', label: 'Type' }, { key: 'docNumber', label: 'Note #' }, { key: 'date', label: 'Date' }, party, location,
    ...includeSource ? [{ key: 'source', label: 'Source' }] : [],
    ...detail ? product : [], ...quantities, { key: 'status', label: 'Status' }, ...detail ? [] : [{ key: 'notes', label: 'Notes' }],
  ], rows, totals);

  if (!rows.length) {
    result.hintCode = 'fulfillment_setup';
    result.nextStepHint = 'Dispatch a Sales Order (GDN) or receive a Purchase Order (GRN).';
  }

  return result;
}
