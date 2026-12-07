import type { JournalEntryRecord } from '@tallymatic/accounting-core';
import { NOMINAL_CODES } from './nominal-codes.js';

export const COST_SENSITIVE_NOMINAL_CODES = new Set<string>([
  NOMINAL_CODES.STOCK,
  NOMINAL_CODES.QUARANTINE_STOCK,
  NOMINAL_CODES.WIP_INVENTORY,
  NOMINAL_CODES.COGS,
  NOMINAL_CODES.MFG_WASTAGE_LOSS,
  NOMINAL_CODES.WARRANTY_EXPENSE,
  NOMINAL_CODES.TRADE_CREDITORS,
  NOMINAL_CODES.LC_LIABILITY,
  NOMINAL_CODES.LANDED_COST_CLEARING,
  NOMINAL_CODES.LC_MARGIN_DEPOSIT,
  NOMINAL_CODES.SUPPLIES_EXPENSE,
  NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT,
  NOMINAL_CODES.ACCUMULATED_DEPRECIATION,
  NOMINAL_CODES.DEPRECIATION_EXPENSE,
  NOMINAL_CODES.ASSET_DISPOSAL_GAIN,
  NOMINAL_CODES.ASSET_DISPOSAL_LOSS,
  NOMINAL_CODES.WHT_DEDUCTIONS,
]);

export const INVENTORY_OR_COGS_CODES = new Set<string>([
  NOMINAL_CODES.STOCK,
  NOMINAL_CODES.QUARANTINE_STOCK,
  NOMINAL_CODES.WIP_INVENTORY,
  NOMINAL_CODES.COGS,
]);

export const COST_ONLY_VOUCHER_TYPES = new Set<string>([
  'OS',
  'VI',
  'VC',
  'VP',
  'VPW',
  'VCR',
  'RVP',
  'RVCR',
  'ADI',
  'ADO',
  'CLM',
  'LND',
  'LC',
  'ASM',
  'DEP',
  'CN',
]);

const REVENUE_MIXED_VOUCHERS = new Set<string>(['SI', 'SC']);

export function isCostOnlyJournalEntry(voucherType: string, lineAccountCodes: Iterable<string>): boolean {
  if (COST_ONLY_VOUCHER_TYPES.has(voucherType)) {
    return true;
  }

  if (REVENUE_MIXED_VOUCHERS.has(voucherType)) {
    return false;
  }

  for (const code of lineAccountCodes) {
    if (COST_SENSITIVE_NOMINAL_CODES.has(code)) {
      return true;
    }
  }

  return false;
}

export function maskJournalEntriesForCost(entries: JournalEntryRecord[]): JournalEntryRecord[] {
  const out: JournalEntryRecord[] = [];

  for (const entry of entries) {
    const codes = entry.lines.map((l) => l.accountCode);

    if (isCostOnlyJournalEntry(entry.voucherType, codes)) {
      continue;
    }

    const visibleLines = entry.lines.filter((l) => !COST_SENSITIVE_NOMINAL_CODES.has(l.accountCode));

    if (visibleLines.length > 0) {
      out.push({ ...entry, lines: visibleLines });
    }
  }

  return out;
}

const COST_DERIVED_CLEARING_REASONS = new Set<string>([
  'supplier_credit_cross_offset',
  'shared_till_supplier_payout',
  'contra_cross_unit_offset',
]);

export function isCostDerivedClearing(row: { reason: string; sourceEntityType: string | null | undefined }): boolean {
  if (COST_DERIVED_CLEARING_REASONS.has(row.reason)) {
    return true;
  }

  const src = row.sourceEntityType ?? '';

  return src.startsWith('supplier_') || src === 'contra_payment';
}
