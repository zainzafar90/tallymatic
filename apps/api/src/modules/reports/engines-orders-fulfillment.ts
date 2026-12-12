import { resolveReportVariant, toMinor } from '@tezaccount/shared';
import type { TezAccountTx } from '@tezaccount/db';
import { loadNoteLines } from './fulfillment-lines.query.js';
import { runOrderReport } from './order-report.js';
import { groupDetailRows } from './report-groups.js';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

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
    const receivedBill = l.billed && /^\d+(\.\d+)?$/.test(l.billed) ? toMinor(l.billed, 4) : 0n;
    const dispatchedBill = l.status === 'invoiced' ? qty : 0n;
    const billed = receipt ? receivedBill : dispatchedBill;

    return { ...l, active, qty, billed, open: active && qty > billed ? qty - billed : 0n };
  }).filter(l => (req.status ? l.status === req.status : l.active)
    && (!pending || l.open > 0n) && (!grouped || l.active) && (!(detail || grouped) || l.productId));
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

  const groups = detail ? lines.map((l): [typeof l] => [l]) : groupRows(lines, l => l.id);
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

  return groupDetailRows(req, result, groups, group => {
    const first = group[0];
    const code = req.groupBy === 'product' ? first.code : first.account;
    const amount = group.reduce((sum, l) => sum + (pending ? l.open : l.qty), 0n);

    return { key: code ?? '', label: code ?? '', amount, scale: 4 };
  }, 'quantity');
}
