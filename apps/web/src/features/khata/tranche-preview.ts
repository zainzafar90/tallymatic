import { formatPkr } from '../../app/format-currency';
import type { CustomerKhataView, InvoiceView, TrancheMode } from './khata.types';

export interface TranchePreviewRow {
  unitId: string;
  unitName: string;
  allocated: number;
  remainingAfter: number;
}

export function previewTrancheSplit(
  invoice: InvoiceView,
  amount: number,
  mode: TrancheMode,
  manual: Record<string, number>
): TranchePreviewRow[] {
  const open = invoice.unitSlices.filter((slice) => slice.remaining > 0);
  const totalRem = open.reduce((sum, slice) => sum + slice.remaining, 0);
  const apply = Math.min(Math.max(0, amount), totalRem);
  if (apply <= 0 || totalRem <= 0) {
    return [];
  }

  if (mode === 'manual') {
    return open.map((slice) => {
      const requested = manual[slice.businessUnitId] ?? 0;
      return {
        unitId: slice.businessUnitId,
        unitName: slice.businessUnitName ?? slice.businessUnitId,
        allocated: Math.min(requested, slice.remaining),
        remainingAfter: Math.max(0, slice.remaining - requested),
      };
    });
  }

  if (mode === 'priority_waterfall') {
    const sorted = [...open].sort((a, b) => a.priorityRank - b.priorityRank);
    let left = apply;
    return sorted.map((slice) => {
      const take = Math.min(left, slice.remaining);
      left = Math.max(0, left - take);
      return {
        unitId: slice.businessUnitId,
        unitName: slice.businessUnitName ?? slice.businessUnitId,
        allocated: Number(take.toFixed(2)),
        remainingAfter: Number((slice.remaining - take).toFixed(2)),
      };
    });
  }

  const applyMinor = Math.round(apply * 100);
  const totalMinor = Math.round(totalRem * 100);
  const raw = open.map((slice) => {
    const remMinor = Math.round(slice.remaining * 100);
    const numerator = applyMinor * remMinor;
    return {
      slice,
      share: Math.floor(numerator / totalMinor),
      remainder: numerator % totalMinor,
    };
  });

  let leftPennies = applyMinor - raw.reduce((sum, item) => sum + item.share, 0);
  const ordered = [...raw].sort(
    (a, b) =>
      b.remainder - a.remainder ||
      b.slice.remaining - a.slice.remaining ||
      a.slice.priorityRank - b.slice.priorityRank
  );
  for (const item of ordered) {
    if (leftPennies <= 0) break;
    item.share += 1;
    leftPennies -= 1;
  }

  return raw.map((item) => ({
    unitId: item.slice.businessUnitId,
    unitName: item.slice.businessUnitName ?? item.slice.businessUnitId,
    allocated: item.share / 100,
    remainingAfter: Number((item.slice.remaining - item.share / 100).toFixed(2)),
  }));
}

export function buildWhatsAppReminderUrl(customer: CustomerKhataView, orgName: string): string {
  const breakdown = customer.openByUnit
    .map((unit) => `• ${unit.unitName}: ${formatPkr(unit.remaining)}`)
    .join('\n');
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://khata.tallymatic.app';
  const message = `Assalam-o-Alaikum ${customer.businessName},\nYour current Khata balance with ${orgName} is ${formatPkr(customer.openReceivable)}.\n${breakdown}\nLive Khata Statement: ${origin}/khata/${customer.liveKhataToken}`;
  const phoneDigits = customer.phone.replace(/[^\d]/g, '');
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`;
}
