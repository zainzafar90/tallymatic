import { allocateLumpSumAcrossInvoices, allocateTranche, type TrancheAllocationResult } from '@tezaccount/accounting-core';
import { minorToDecimalString, toMinor, type MinorUnits } from '@tezaccount/shared';
import type { InvoiceView, TrancheMode } from './khata.types';
import { CASH_ACCOUNT_CODE } from '../sales/payment-method-account';
import { toCoreSlices } from './tranche-preview';

export type SplitMode = Exclude<TrancheMode, 'manual'>;
export type ReceiptRoute = 'tranche' | 'pdc';
export type ReceiptMethod = 'cash' | 'bank' | 'cheque';

export interface ReceivePlan {
  appliedMinor: MinorUnits;
  surplusMinor: MinorUnits;
  allocations: Array<{ invoiceId: string; amountMajor: string }>;
  divisions: Array<{ name: string; minor: MinorUnits }>;
  picksExceedAmount: boolean;
}

interface PlannedBill {
  invoiceId: string;
  allocation: TrancheAllocationResult;
}

export function oldestFirst(invoices: InvoiceView[]): InvoiceView[] {
  return [...invoices].sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.id.localeCompare(b.id));
}

export function sumOpenMinor(invoices: InvoiceView[]): MinorUnits {
  return invoices.reduce(
    (sum, inv) => sum + toCoreSlices(inv).reduce((s, slice) => s + slice.remainingAmountMinor, 0n),
    0n
  );
}

export function isMoneyInput(value: string): boolean {
  return /^\d{1,12}(\.\d{1,2})?$/.test(value.trim());
}

export function invalidInvoicePicks(openInvoices: InvoiceView[], picks: Record<string, string>): boolean {
  const open = new Map(openInvoices.map(inv => [inv.id, sumOpenMinor([inv])]));

  return Object.entries(picks).some(([id, amount]) =>
    amount.trim() !== '' && (!isMoneyInput(amount) || parseMinorOrZero(amount) > (open.get(id) ?? 0n))
  );
}

export function parseMinorOrZero(value: string): MinorUnits {
  try {
    return toMinor(value.trim() === '' ? '0' : value);
  } catch {
    return 0n;
  }
}

function planByOldest(invoices: InvoiceView[], totalMinor: MinorUnits, mode: SplitMode): PlannedBill[] {
  const core = invoices.map((inv) => ({ invoiceId: inv.id, invoiceDate: inv.invoiceDate, slices: toCoreSlices(inv) }));

  return allocateLumpSumAcrossInvoices(core, totalMinor, mode).perInvoice;
}

function planByPicks(invoices: InvoiceView[], picks: Record<string, string>, mode: SplitMode): PlannedBill[] {
  return oldestFirst(invoices).flatMap((inv) => {
    const pickMinor = parseMinorOrZero(picks[inv.id] ?? '');
    const slices = toCoreSlices(inv);
    const openMinor = slices.reduce((s, slice) => s + slice.remainingAmountMinor, 0n);

    if (pickMinor <= 0n || openMinor <= 0n) {
      return [];
    }

    return [{ invoiceId: inv.id, allocation: allocateTranche(slices, pickMinor <= openMinor ? pickMinor : openMinor, mode) }];
  });
}

function collectDivisions(invoices: InvoiceView[], planned: PlannedBill[]): ReceivePlan['divisions'] {
  const names = new Map(invoices.flatMap((inv) => inv.unitSlices.map((s) => [s.businessUnitId, s.businessUnitName ?? s.businessUnitId] as const)));
  const totals = new Map<string, MinorUnits>();

  for (const bill of planned) {
    for (const item of bill.allocation.allocations) {
      totals.set(item.businessUnitId, (totals.get(item.businessUnitId) ?? 0n) + item.allocatedMinor);
    }
  }

  return [...totals.entries()]
    .filter(([, minor]) => minor > 0n)
    .map(([id, minor]) => ({ name: names.get(id) ?? id, minor }));
}

function pickPlanner(
  invoices: InvoiceView[],
  totalMinor: MinorUnits,
  mode: SplitMode,
  picks: Record<string, string> | undefined
): PlannedBill[] {
  if (picks) {
    return planByPicks(invoices, picks, mode);
  }

  return totalMinor > 0n ? planByOldest(invoices, totalMinor, mode) : [];
}

export function buildReceivePlan(
  openInvoices: InvoiceView[],
  totalMinor: MinorUnits,
  mode: SplitMode,
  picks?: Record<string, string>
): ReceivePlan {
  const usePicks = picks !== undefined && Object.values(picks).some((v) => parseMinorOrZero(v) > 0n);
  const planned = pickPlanner(openInvoices, totalMinor, mode, usePicks ? picks : undefined);
  const applied = planned.reduce((sum, bill) => sum + bill.allocation.appliedMinor, 0n);

  return {
    appliedMinor: applied,
    surplusMinor: totalMinor > applied ? totalMinor - applied : 0n,
    allocations: planned
      .filter((bill) => bill.allocation.appliedMinor > 0n)
      .map((bill) => ({ invoiceId: bill.invoiceId, amountMajor: minorToDecimalString(bill.allocation.appliedMinor) })),
    divisions: collectDivisions(openInvoices, planned),
    picksExceedAmount: usePicks && applied > totalMinor,
  };
}

export function resolveReceiptRoute(method: ReceiptMethod, chequeDate: string, today: string): ReceiptRoute {
  return method === 'cheque' && chequeDate > today ? 'pdc' : 'tranche';
}

export function selectableBankAccounts<T extends { code: string }>(accounts: T[]): T[] {
  return accounts.filter((account) => account.code !== CASH_ACCOUNT_CODE);
}

export function resolveSplitMode(orgMode: string | undefined, choice: SplitMode | undefined): SplitMode | undefined {
  if (choice) {
    return choice;
  }

  if (orgMode === undefined) {
    return undefined;
  }

  return orgMode === 'priority_waterfall' ? 'priority_waterfall' : 'pro_rata';
}

export function describeFullBalance(openBillsMinor: MinorUnits, ledgerMinor: MinorUnits) {
  if (ledgerMinor <= 0n) {
    return { amountMinor: 0n, creditMinor: 0n };
  }

  return { amountMinor: ledgerMinor, creditMinor: openBillsMinor > ledgerMinor ? openBillsMinor - ledgerMinor : 0n };
}
