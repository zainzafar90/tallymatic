import { desc } from 'drizzle-orm';
import {
  customers,
  fulfillmentNotes,
  purchaseOrderLines,
  purchaseOrders,
  salesOrderLines,
  salesOrders,
  suppliers,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber, resolveReportVariant } from '@tallymatic/shared';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runOrdersAndFulfillmentEngine(
  tx: TallymaticTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const variant = resolveReportVariant(req.engineId, req.presetName);
  const [custRows, suppRows, soRows, solRows, poRows, polRows, noteRows] = await Promise.all([
    tx.select().from(customers),
    tx.select().from(suppliers),
    tx.select().from(salesOrders).orderBy(desc(salesOrders.docDate)),
    tx.select().from(salesOrderLines),
    tx.select().from(purchaseOrders).orderBy(desc(purchaseOrders.orderDate)),
    tx.select().from(purchaseOrderLines),
    tx.select().from(fulfillmentNotes).orderBy(desc(fulfillmentNotes.docDate)),
  ]);
  const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
  const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));

  if (req.engineId === 'order_pipeline') {
    const soMapped = soRows.filter((o) => !req.partyId || o.customerId === req.partyId).map((o) => {
      const lines = solRows.filter((l) => l.orderId === o.id);
      const ordered = lines.reduce((a, l) => a + Number(l.qtyOrdered), 0);
      const dispatched = lines.reduce((a, l) => a + Number(l.qtyDispatched), 0);
      const invoiced = lines.reduce((a, l) => a + Number(l.qtyInvoiced), 0);

      return {
        type: o.docType, docNumber: o.docNumber, date: o.docDate,
        party: custById.get(o.customerId) ?? 'Customer',
        ordered, fulfilled: dispatched, billed: invoiced, open: Math.max(0, ordered - invoiced),
        total: minorToNumber(o.totalMinor), status: o.status,
      };
    });
    const poMapped = poRows.filter((p) => !req.partyId || p.supplierId === req.partyId).map((p) => {
      const lines = polRows.filter((l) => l.purchaseOrderId === p.id);
      const ordered = lines.reduce((a, l) => a + Number(l.qtyOrderedBase), 0);
      const received = lines.reduce((a, l) => a + Number(l.qtyReceivedBase), 0);
      const billed = lines.reduce((a, l) => a + Number(l.qtyBilledBase), 0);

      return {
        type: 'PO', docNumber: p.poNumber, date: p.orderDate,
        party: suppById.get(p.supplierId) ?? 'Supplier',
        ordered, fulfilled: received, billed, open: Math.max(0, ordered - billed),
        total: minorToNumber(p.totalMinor), status: billed > ordered ? 'overbilled' : p.status,
      };
    });
    const rows = variant === 'po_pending' ? poMapped : soMapped;

    return {
      engineId: req.engineId,
      title: variant === 'po_pending' ? 'Purchase Orders Pipeline (PO)' : 'Sales Orders & Quotations Pipeline (SQ / SO)',
      presetName: req.presetName ?? (variant === 'po_pending' ? 'Purchase Orders Detail Pending' : 'Sale Orders Detail Pending'),
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'type', label: 'Type', type: 'string' },
        { key: 'docNumber', label: 'Document #', type: 'string' },
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'party', label: 'Party', type: 'string' },
        { key: 'ordered', label: 'Ordered Qty', type: 'number' },
        { key: 'fulfilled', label: 'Dispatched/Recvd', type: 'number' },
        { key: 'billed', label: 'Billed Qty', type: 'number' },
        { key: 'open', label: 'Open Qty', type: 'number' },
        { key: 'total', label: 'Amount', type: 'number' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { orders: rows.length },
    };
  }

  const wantDocType = variant === 'grn_register' ? 'GRN' : 'GDN';
  const rows = noteRows
    .filter((n) => n.docType === wantDocType)
    .map((n) => ({
      type: n.docType,
      docNumber: n.docNumber,
      date: n.docDate,
      party: n.partyType === 'customer' ? (custById.get(n.partyId) ?? 'Customer') : (suppById.get(n.partyId) ?? 'Supplier'),
      status: n.status,
      notes: n.notes ?? '',
    }));

  return {
    engineId: req.engineId,
    title: wantDocType === 'GRN' ? 'Goods Receipt Note Register (GRN)' : 'Goods Dispatch Note Register (GDN)',
    presetName: req.presetName ?? (wantDocType === 'GRN' ? 'Goods Receipt Note (By Supplier)' : 'Goods Dispatch Note (By Date)'),
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    nextStepHint: rows.length === 0 ? 'Dispatch a Sales Order (GDN) or receive a Purchase Order (GRN).' : undefined,
    hintCode: rows.length === 0 ? 'fulfillment_setup' : undefined,
    columns: [
      { key: 'type', label: 'Type', type: 'string' },
      { key: 'docNumber', label: 'Note #', type: 'string' },
      { key: 'date', label: 'Date', type: 'string' },
      { key: 'party', label: 'Party', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
      { key: 'notes', label: 'Notes', type: 'string' },
    ],
    rows,
    totals: { notes: rows.length },
  };
}
