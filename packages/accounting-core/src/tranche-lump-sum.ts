import type { MinorUnits, TrancheAllocationMode } from '@tezaccount/shared';
import {
  allocateTranche,
  type DivisionSlice,
  type TrancheAllocationResult,
} from './tranche-allocator.js';

export interface OpenInvoiceForFifo {
  invoiceId: string;
  invoiceDate: string;
  slices: DivisionSlice[];
}

export interface MultiInvoiceTrancheResult {
  perInvoice: Array<{ invoiceId: string; allocation: TrancheAllocationResult }>;
  unallocatedCustomerAdvanceMinor: MinorUnits;
}

export function allocateLumpSumAcrossInvoices(
  openInvoices: OpenInvoiceForFifo[],
  lumpSumMinor: MinorUnits,
  mode: Exclude<TrancheAllocationMode, 'manual'> = 'pro_rata'
): MultiInvoiceTrancheResult {
  const sorted = [...openInvoices].sort((a, b) => {
    if (a.invoiceDate !== b.invoiceDate) {
      return a.invoiceDate.localeCompare(b.invoiceDate);
    }

    return a.invoiceId.localeCompare(b.invoiceId);
  });

  let remainingCash = lumpSumMinor;
  const perInvoice: MultiInvoiceTrancheResult['perInvoice'] = [];

  for (const inv of sorted) {
    if (remainingCash <= 0n) {
      break;
    }

    const invOpen = inv.slices.reduce((sum, slice) => sum + slice.remainingAmountMinor, 0n);

    if (invOpen <= 0n) {
      continue;
    }

    const payHere = remainingCash <= invOpen ? remainingCash : invOpen;
    const allocation = allocateTranche(inv.slices, payHere, mode);

    perInvoice.push({ invoiceId: inv.invoiceId, allocation });
    remainingCash -= allocation.appliedMinor;
  }

  return { perInvoice, unallocatedCustomerAdvanceMinor: remainingCash };
}
