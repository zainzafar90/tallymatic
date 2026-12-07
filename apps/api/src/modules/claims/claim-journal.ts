import type {
  ClaimSliceAdjustmentResult,
  JournalLineInput,
} from '@tallymatic/accounting-core';
import type { ClaimResolution, MinorUnits } from '@tallymatic/shared';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export interface CreditClaimJournalParams {
  claimNumber: string;
  claimDate: string;
  resolution: ClaimResolution;
  productId: string;
  productName: string;
  customerId: string;
  businessUnitId: string;
  directCashAccountCode?: string;
  approvedAmountMinor: MinorUnits;
  totalCostMinor: MinorUnits;
  isSupplierRecoverable: boolean;
  sliceAdjustment: ClaimSliceAdjustmentResult;
}

export function buildCreditClaimJournalLines(params: CreditClaimJournalParams): JournalLineInput[] {
  const settledIso = `${params.claimDate}T00:00:00.000Z`;
  const refundMinor = params.sliceAdjustment.cashRefundMinor;
  const nonRefundMinor = params.approvedAmountMinor - refundMinor;
  const lines: JournalLineInput[] = [];

  if (nonRefundMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.SALES_RETURNS,
      description: `${params.claimNumber} sales return ${params.productName}`,
      debitBaseMinor: nonRefundMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    });
  }

  /* Tag refunded sales-return leg as cash-settled so cash-basis TB stays balanced */
  if (refundMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.SALES_RETURNS,
      description: `${params.claimNumber} cash-refunded return ${params.productName}`,
      debitBaseMinor: refundMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  if (params.sliceAdjustment.directUnitCreditMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `${params.claimNumber} direct AR reduction`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.sliceAdjustment.directUnitCreditMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    });
  }

  /* Post both legs of Inter-Unit Clearing so each Business Unit TB balances */
  for (const offset of params.sliceAdjustment.crossOffsets) {
    lines.push(
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.claimNumber} clearing payable by claimed unit`,
        debitBaseMinor: 0n,
        creditBaseMinor: offset.amountMinor,
        businessUnitId: offset.fromBusinessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
      },
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.claimNumber} clearing receivable by offset unit`,
        debitBaseMinor: offset.amountMinor,
        creditBaseMinor: 0n,
        businessUnitId: offset.toBusinessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
      },
      {
        accountCode: NOMINAL_CODES.DEBTORS,
        description: `${params.claimNumber} cross-unit AR offset`,
        debitBaseMinor: 0n,
        creditBaseMinor: offset.amountMinor,
        businessUnitId: offset.toBusinessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
      }
    );
  }

  if (params.sliceAdjustment.customerCreditLeftoverMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `${params.claimNumber} customer credit surplus`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.sliceAdjustment.customerCreditLeftoverMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    });
  }

  if (refundMinor > 0n) {
    if (params.directCashAccountCode) {
      lines.push({
        accountCode: params.directCashAccountCode,
        description: `${params.claimNumber} direct unit cash refund`,
        debitBaseMinor: 0n,
        creditBaseMinor: refundMinor,
        businessUnitId: params.businessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
        cashSettledAt: settledIso,
      });
    } else {
      lines.push(
        {
          accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
          description: `${params.claimNumber} shared till refund clearing`,
          debitBaseMinor: 0n,
          creditBaseMinor: refundMinor,
          businessUnitId: params.businessUnitId,
          partyType: 'customer',
          partyId: params.customerId,
          cashSettledAt: settledIso,
        },
        {
          accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
          description: `${params.claimNumber} shared till refund offset`,
          debitBaseMinor: refundMinor,
          creditBaseMinor: 0n,
          partyType: 'customer',
          partyId: params.customerId,
          cashSettledAt: settledIso,
        },
        {
          accountCode: NOMINAL_CODES.CASH_ON_HAND,
          description: `${params.claimNumber} shared till cash refund`,
          debitBaseMinor: 0n,
          creditBaseMinor: refundMinor,
          partyType: 'customer',
          partyId: params.customerId,
          cashSettledAt: settledIso,
        }
      );
    }
  }

  if (params.resolution === 'invoice_credit' && params.totalCostMinor > 0n) {
    lines.push(
      {
        accountCode: params.isSupplierRecoverable
          ? NOMINAL_CODES.QUARANTINE_STOCK
          : NOMINAL_CODES.WARRANTY_EXPENSE,
        description: `${params.claimNumber} defective return to quarantine`,
        debitBaseMinor: params.totalCostMinor,
        creditBaseMinor: 0n,
        businessUnitId: params.businessUnitId,
        productId: params.productId,
      },
      {
        accountCode: NOMINAL_CODES.COGS,
        description: `${params.claimNumber} COGS reversal`,
        debitBaseMinor: 0n,
        creditBaseMinor: params.totalCostMinor,
        businessUnitId: params.businessUnitId,
        productId: params.productId,
      }
    );
  }

  return lines;
}

export function buildSwapClaimJournalLines(params: {
  claimNumber: string;
  productId: string;
  productName: string;
  businessUnitId: string;
  totalCostMinor: MinorUnits;
  isSupplierRecoverable: boolean;
}): JournalLineInput[] {
  if (params.totalCostMinor <= 0n) {
    return [];
  }

  return [
    {
      accountCode: params.isSupplierRecoverable
        ? NOMINAL_CODES.QUARANTINE_STOCK
        : NOMINAL_CODES.WARRANTY_EXPENSE,
      description: `${params.claimNumber} swap ${params.productName}`,
      debitBaseMinor: params.totalCostMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      productId: params.productId,
    },
    {
      accountCode: NOMINAL_CODES.STOCK,
      description: `${params.claimNumber} replacement stock issued`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.totalCostMinor,
      businessUnitId: params.businessUnitId,
      productId: params.productId,
    },
  ];
}
