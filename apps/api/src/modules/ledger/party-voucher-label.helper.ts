const VOUCHER_LABELS: Record<string, string> = {
  SI: 'Sale Invoice',
  SC: 'Sale Credit / Return',
  SR: 'Sale Receipt',
  RSR: 'Receipt Refund',
  CLM: 'Warranty Claim Credit',
  CN: 'Contra Settlement',
  VI: 'Supplier Bill',
  VC: 'Supplier Credit / Return',
  VP: 'Supplier Payment',
  VPW: 'Supplier Payment (incl. WHT)',
  JN: 'Journal / Reversal',
};

export interface PartyVoucherLabelInput {
  voucherType: string;
  voucherNo: string;
  reference: string | null;
  memo: string | null;
  reversalOfEntryId: string | null;
  sourceEntityType?: string | null;
}

function isOpeningBalanceVoucher(row: PartyVoucherLabelInput): boolean {
  return (
    row.sourceEntityType === 'opening_balance' ||
    /^OB-/i.test(row.voucherNo) ||
    row.reference?.toUpperCase() === 'OPENING-BALANCE' ||
    /^(Customer|Supplier) Opening Balance\b/i.test(row.memo ?? '')
  );
}

export function formatPartyVoucherDetails(row: PartyVoucherLabelInput): string {
  if (row.reversalOfEntryId) {
    return row.memo || `Reversal (${row.reference ?? row.voucherNo})`;
  }

  if (isOpeningBalanceVoucher(row)) {
    const ref = (row.reference ?? '').trim();
    const hasBillRef = ref.length > 0 && ref.toUpperCase() !== 'OPENING-BALANCE' && ref.toUpperCase() !== row.voucherNo.toUpperCase();

    return hasBillRef ? `Opening Balance · ${ref}` : 'Opening Balance';
  }

  return VOUCHER_LABELS[row.voucherType] ?? row.voucherType;
}
