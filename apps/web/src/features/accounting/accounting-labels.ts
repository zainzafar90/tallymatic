import type { ParseKeys, TFunction } from 'i18next';
import type { JournalStatus } from '@tezaccount/shared';

type AccountingKey = ParseKeys<['accounting', 'common']>;
export type AccountingTFunction = TFunction<['accounting', 'common']>;

const CATEGORY_KEYS: Record<string, AccountingKey> = {
  asset: 'types.asset',
  liability: 'types.liability',
  equity: 'types.equity',
  income: 'types.income',
  expense: 'types.expense',
};

const REASON_KEYS: Record<string, AccountingKey> = {
  void_reversal: 'clearing.reasons.voidReversal',
  shared_till_supplier_payout: 'clearing.reasons.sharedTillSupplierPayout',
  supplier_credit_cross_offset: 'clearing.reasons.supplierCreditCrossOffset',
  receipt_refund_clearing: 'clearing.reasons.receiptRefundClearing',
  sales_credit_refund_clearing: 'clearing.reasons.salesCreditRefundClearing',
  contra_cross_unit_offset: 'clearing.reasons.contraCrossUnitOffset',
  shared_till_collection: 'clearing.reasons.sharedTillCollection',
  credit_offset_reclass: 'clearing.reasons.creditOffsetReclass',
  claim_refund_clearing: 'clearing.reasons.claimRefundClearing',
  late_claim_cross_offset: 'clearing.reasons.lateClaimCrossOffset',
};

const STATUS_KEYS: Record<JournalStatus, AccountingKey> = {
  draft: 'common:status.draft',
  pending_approval: 'common:status.pending_approval',
  posted: 'common:status.posted',
  reversed: 'common:status.reversed',
};

export function categoryLabel(t: AccountingTFunction, category: string): string {
  const key = CATEGORY_KEYS[category];

  return key ? t(key) : category;
}

export function clearingReasonLabel(t: AccountingTFunction, reason: string): string {
  const key = REASON_KEYS[reason];

  return key ? t(key) : reason.replace(/_/g, ' ');
}

export function journalStatusLabel(t: AccountingTFunction, status: string): string {
  const key = STATUS_KEYS[status as JournalStatus] as AccountingKey | undefined;

  return key ? t(key) : status;
}
