import { projectReturn } from '@tezaccount/accounting-core';
import { isWalkInCustomerName, minorToNumber, toMinor, type SalesCreditRefundMode } from '@tezaccount/shared';
import type { ClaimResolutionKind, ClaimSurplusMode } from '../../khata/khata.types';
import type { ReturnableLineDto } from './quick-return.api';
import { estimateSingleLineReturnSurplus } from './return-refund-picker';

export function previewQuickReturn(input: {
  line: ReturnableLineDto;
  qtyNum: number;
  mode: 'return_good' | 'warranty_claim';
  resolution: ClaimResolutionKind;
  approvedAmount: string;
  surplusMode: ClaimSurplusMode;
  refundMode: SalesCreditRefundMode;
}) {
  const { line, qtyNum, mode, resolution, approvedAmount, surplusMode, refundMode } = input;
  const isDirectSwap = mode === 'warranty_claim' && resolution === 'direct_swap';
  const isPartialAllowance = mode === 'warranty_claim' && resolution === 'partial_allowance';
  const unitRemaining = line.unitSliceRemaining ?? line.invoiceBalanceDue;
  const isWalkIn = isWalkInCustomerName(line.customerName);
  const good = mode === 'return_good';
  const lineEst = estimateSingleLineReturnSurplus({
    ...line, qty: qtyNum, unitRemaining,
  });
  const partial = /^\d+(\.\d{1,2})?$/.test(approvedAmount) ? toMinor(approvedAmount) : 0n;
  const amountMinor = isPartialAllowance ? partial : toMinor(lineEst.estCredit);
  const projected = projectReturn({
    amount: isDirectSwap ? 0n : amountMinor, unitDue: toMinor(unitRemaining), invoiceDue: toMinor(line.invoiceBalanceDue),
    customerBalance: line.customerBalanceMinor === undefined ? undefined : BigInt(line.customerBalanceMinor),
    crossOffset: !good && surplusMode === 'cross_offset_with_clearing',
    refundCash: good ? isWalkIn || refundMode === 'cash_refund' : surplusMode === 'cash_refund',
  });
  const surplusCredit = minorToNumber(projected.surplus);

  return { projected, amountMinor, maxAllowance: lineEst.estCredit, surplusCredit, isWalkIn, isDirectSwap, isPartialAllowance };
}
