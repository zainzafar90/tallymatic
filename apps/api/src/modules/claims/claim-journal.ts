import type {
  ClaimSliceAdjustmentResult,
  JournalLineInput,
} from '@tallymatic/accounting-core';
import type { ClaimResolution, MinorUnits } from '@tallymatic/shared';

export interface CreditClaimJournalParams {
  claimNumber: string;
  claimDate: string;
  resolution: ClaimResolution;
  productId: string;
  productName: string;
  customerId: string;
  businessUnitId: string;
  approvedAmountMinor: MinorUnits;
  totalCostMinor: MinorUnits;
  isSupplierRecoverable: boolean;
  sliceAdjustment: ClaimSliceAdjustmentResult;
}

export function buildCreditClaimJournalLines(params: CreditClaimJournalParams): JournalLineInput[] {
  const lines: JournalLineInput[] = [
    {
      accountCode: '410102',
      description: `${params.claimNumber} sales return ${params.productName}`,
      debitBaseMinor: params.approvedAmountMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    },
  ];

  if (params.sliceAdjustment.directUnitCreditMinor > 0n) {
    lines.push({
      accountCode: '230201',
      description: `${params.claimNumber} direct AR reduction`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.sliceAdjustment.directUnitCreditMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    });
  }

  for (const offset of params.sliceAdjustment.crossOffsets) {
    lines.push({
      accountCode: '230201',
      description: `${params.claimNumber} cross-unit offset`,
      debitBaseMinor: 0n,
      creditBaseMinor: offset.amountMinor,
      businessUnitId: offset.toBusinessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    });
  }

  if (params.sliceAdjustment.customerCreditLeftoverMinor > 0n) {
    lines.push({
      accountCode: '120501',
      description: `${params.claimNumber} customer credit surplus`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.sliceAdjustment.customerCreditLeftoverMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
    });
  }

  if (params.sliceAdjustment.cashRefundMinor > 0n) {
    lines.push({
      accountCode: '230901',
      description: `${params.claimNumber} cash refund`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.sliceAdjustment.cashRefundMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: `${params.claimDate}T00:00:00.000Z`,
    });
  }

  if (params.resolution === 'invoice_credit' && params.totalCostMinor > 0n) {
    lines.push(
      {
        accountCode: params.isSupplierRecoverable ? '230102' : '510301',
        description: `${params.claimNumber} defective return to quarantine`,
        debitBaseMinor: params.totalCostMinor,
        creditBaseMinor: 0n,
        businessUnitId: params.businessUnitId,
        productId: params.productId,
      },
      {
        accountCode: '510205',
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
