import type { TFunction } from 'i18next';
import {
  allocateLumpSumAcrossInvoices,
  allocateTranche,
  type DivisionSlice,
} from '@tezaccount/accounting-core';
import { minorStringToBigInt, minorToNumber, toMinor, type MinorUnits } from '@tezaccount/shared';
import { formatPkr } from '../../app/format-currency';
import type { CustomerKhataView, InvoiceView, TrancheMode } from './khata.types';

export interface TranchePreviewRow {
  unitId: string;
  unitName: string;
  allocated: number;
  remainingAfter: number;
}

export function toCoreSlices(invoice: InvoiceView): DivisionSlice[] {
  return invoice.unitSlices
    .filter((slice) => (slice.remainingMinor ? minorStringToBigInt(slice.remainingMinor) > 0n : slice.remaining > 0))
    .map((slice) => ({
      businessUnitId: slice.businessUnitId,
      businessUnitName: slice.businessUnitName,
      priorityRank: slice.priorityRank,
      originalAmountMinor: slice.originalMinor
        ? minorStringToBigInt(slice.originalMinor)
        : toMinor(slice.original.toFixed(2)),
      creditedAmountMinor: slice.creditedMinor
        ? minorStringToBigInt(slice.creditedMinor)
        : toMinor(slice.credited.toFixed(2)),
      paidAmountMinor: slice.paidMinor
        ? minorStringToBigInt(slice.paidMinor)
        : toMinor(slice.paid.toFixed(2)),
      remainingAmountMinor: slice.remainingMinor
        ? minorStringToBigInt(slice.remainingMinor)
        : toMinor(slice.remaining.toFixed(2)),
    }));
}

export function previewTrancheSplit(
  invoice: InvoiceView,
  amountInput: string | number,
  mode: TrancheMode,
  manual: Record<string, string | number>
): TranchePreviewRow[] {
  const open = toCoreSlices(invoice);

  if (open.length === 0) {
    return [];
  }

  let amountMinor: MinorUnits;

  try {
    amountMinor = toMinor(amountInput);
  } catch {
    return [];
  }

  if (amountMinor <= 0n) {
    return [];
  }

  if (mode === 'manual') {
    return open.map((slice) => {
      let requestedMinor: MinorUnits;

      try {
        requestedMinor = toMinor(manual[slice.businessUnitId] ?? 0);
      } catch {
        requestedMinor = 0n;
      }

      const capped = requestedMinor <= slice.remainingAmountMinor ? requestedMinor : slice.remainingAmountMinor;
      const after = slice.remainingAmountMinor > capped ? slice.remainingAmountMinor - capped : 0n;

      return {
        unitId: slice.businessUnitId,
        unitName: slice.businessUnitName ?? slice.businessUnitId,
        allocated: minorToNumber(capped),
        remainingAfter: minorToNumber(after),
      };
    });
  }

  const nameById = new Map(open.map((slice) => [slice.businessUnitId, slice.businessUnitName ?? slice.businessUnitId]));
  const result = allocateTranche(open, amountMinor, mode);

  return result.allocations.map((alloc) => ({
    unitId: alloc.businessUnitId,
    unitName: nameById.get(alloc.businessUnitId) ?? alloc.businessUnitId,
    allocated: minorToNumber(alloc.allocatedMinor),
    remainingAfter: minorToNumber(alloc.remainingAfterMinor),
  }));
}

export function previewMultiInvoiceTranche(
  openInvoices: InvoiceView[],
  amountInput: string | number,
  mode: Exclude<TrancheMode, 'manual'>
): TranchePreviewRow[] {
  let amountMinor: MinorUnits;

  try {
    amountMinor = toMinor(amountInput);
  } catch {
    return [];
  }

  if (amountMinor <= 0n || openInvoices.length === 0) {
    return [];
  }

  const nameById = new Map<string, string>();
  const coreInvoices = openInvoices.map((inv) => {
    const slices = toCoreSlices(inv);

    for (const slice of slices) {
      nameById.set(slice.businessUnitId, slice.businessUnitName ?? slice.businessUnitId);
    }

    return { invoiceId: inv.id, invoiceDate: inv.invoiceDate, slices };
  });

  const multi = allocateLumpSumAcrossInvoices(coreInvoices, amountMinor, mode);
  const agg = new Map<string, { allocated: MinorUnits; remaining: MinorUnits }>();

  for (const inv of coreInvoices) {
    const matched = multi.perInvoice.find((entry) => entry.invoiceId === inv.invoiceId);

    for (const slice of inv.slices) {
      const alloc = matched?.allocation.allocations.find((item) => item.businessUnitId === slice.businessUnitId);
      const current = agg.get(slice.businessUnitId) ?? { allocated: 0n, remaining: 0n };

      current.allocated += alloc?.allocatedMinor ?? 0n;
      current.remaining += alloc ? alloc.remainingAfterMinor : slice.remainingAmountMinor;
      agg.set(slice.businessUnitId, current);
    }
  }

  return [...agg.entries()].map(([unitId, totals]) => ({
    unitId,
    unitName: nameById.get(unitId) ?? unitId,
    allocated: minorToNumber(totals.allocated),
    remainingAfter: minorToNumber(totals.remaining),
  }));
}

export function buildWhatsAppReminderUrl(
  customer: CustomerKhataView,
  orgName: string,
  t: TFunction<'ledger'>
): string {
  const breakdown = customer.openByUnit
    .map((unit) => `• ${unit.unitName}: ${formatPkr(unit.remaining)}`)
    .join('\n');
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://tezaccount.com';
  const message = t('whatsapp.message', {
    name: customer.businessName,
    org: orgName,
    amount: formatPkr(customer.openReceivable),
    breakdown,
    url: `${origin}/khata/${customer.liveKhataToken}`,
  });
  const phoneDigits = customer.phone.replace(/[^\d]/g, '');

  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`;
}
