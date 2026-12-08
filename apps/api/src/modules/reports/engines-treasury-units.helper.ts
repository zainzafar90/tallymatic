import { asc, desc, eq } from 'drizzle-orm';
import {
  businessUnits,
  interUnitClearingEntries,
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  type TallymaticTx,
} from '@tallymatic/db';
import { generatedValueField, minorToNumber, type GeneratedValueCode } from '@tallymatic/shared';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { computeDivisionCashCollectedMap } from '../tranches/division-cash.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runBusinessUnitSettlementReportTx(
  tx: TallymaticTx,
  req: ReportRunRequest,
  variant: string,
  hideCost = false
): Promise<ReportExecutionResult> {
  const [unitRows, invRows, sliceRows, rawClearingRows, rcpRows, allocRows] = await Promise.all([
    tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
    tx.select({ id: salesInvoices.id, docType: salesInvoices.docType, status: salesInvoices.status }).from(salesInvoices),
    tx.select().from(invoiceUnitSlices).where(eq(invoiceUnitSlices.documentType, 'SI')),
    tx.select().from(interUnitClearingEntries).orderBy(desc(interUnitClearingEntries.entryDate)),
    tx.select({ id: salesReceipts.id, status: salesReceipts.status, whtAmountMinor: salesReceipts.whtAmountMinor }).from(salesReceipts),
    tx.select().from(receiptUnitAllocations).where(eq(receiptUnitAllocations.settlementType, 'SR')),
  ]);
  const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;
  const unitNameById = new Map(unitRows.map((u) => [u.id, `${u.code} · ${u.name}`]));

  if (variant === 'division_clearing') {
    const shopCashbox: GeneratedValueCode = 'shop_cashbox';
    const divisionCells = (column: string, unitId: string | null) => (unitId
      ? { [column]: unitNameById.get(unitId) ?? 'Division' }
      : { [column]: 'Shop Cashbox', [generatedValueField(column)]: shopCashbox });
    const rows = clearingRows.map((c) => ({
      date: c.entryDate,
      reason: c.reason,
      ...divisionCells('fromDivision', c.fromUnitId),
      ...divisionCells('toDivision', c.toUnitId),
      amount: minorToNumber(c.amountMinor),
      notes: c.notes ?? '',
    }));

    return {
      engineId: req.engineId,
      title: 'Inter-Division Clearing Ledger',
      presetName: req.presetName ?? 'Inter-Division Clearing Ledger',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'reason', label: 'Reason', type: 'string' },
        { key: 'fromDivision', label: 'From Division', type: 'string' },
        { key: 'toDivision', label: 'To Division', type: 'string' },
        { key: 'amount', label: 'Amount', type: 'number' },
        { key: 'notes', label: 'Notes', type: 'string' },
      ],
      rows,
      totals: { entries: rows.length },
    };
  }

  const activeInvIds = new Set(invRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.status !== 'draft').map((i) => i.id));
  const cashByUnit = computeDivisionCashCollectedMap(rcpRows, allocRows);
  const rows = unitRows.map((u) => {
    const slices = sliceRows.filter((s) => s.businessUnitId === u.id && activeInvIds.has(s.documentId));
    const clearingIn = clearingRows.filter((c) => c.toUnitId === u.id).reduce((a, c) => a + c.amountMinor, 0n);
    const clearingOut = clearingRows.filter((c) => c.fromUnitId === u.id).reduce((a, c) => a + c.amountMinor, 0n);

    return {
      code: u.code,
      division: u.name,
      billed: minorToNumber(slices.reduce((a, s) => a + s.originalAmountMinor, 0n)),
      collected: minorToNumber(cashByUnit.get(u.id) ?? 0n),
      credited: minorToNumber(slices.reduce((a, s) => a + s.creditedAmountMinor, 0n)),
      openAr: minorToNumber(slices.reduce((a, s) => a + s.remainingAmountMinor, 0n)),
      clearingDue: minorToNumber(clearingIn - clearingOut),
    };
  });

  return {
    engineId: req.engineId,
    title: 'Business Unit Settlement & Division Cash',
    presetName: req.presetName ?? 'Division Cashbox & Tranche Settlement',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'missing_prerequisite' : 'ok',
    columns: [
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'division', label: 'Division', type: 'string' },
      { key: 'billed', label: 'Billed', type: 'number' },
      { key: 'collected', label: 'Collected', type: 'number' },
      { key: 'credited', label: 'Credited', type: 'number' },
      { key: 'openAr', label: 'Open AR', type: 'number' },
      { key: 'clearingDue', label: 'Inter-Unit Due', type: 'number' },
    ],
    rows,
    totals: { divisions: rows.length },
  };
}
