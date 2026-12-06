import type { JournalLineInput } from '@tallymatic/accounting-core';
import type { MinorUnits } from '@tallymatic/shared';

export interface InvoiceLineJournalParams {
  invoiceNumber: string;
  customerId: string;
  productId: string;
  productName: string;
  businessUnitId: string;
  netTotalMinor: MinorUnits;
  taxableMinor: MinorUnits;
  taxMinor: MinorUnits;
  cogsMinor: MinorUnits;
}

export function buildInvoiceLineJournalLines(params: InvoiceLineJournalParams): JournalLineInput[] {
  const lines: JournalLineInput[] = [
    {
      accountCode: '230201',
      description: `${params.invoiceNumber} ${params.productName}`,
      debitBaseMinor: params.netTotalMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      productId: params.productId,
    },
    {
      accountCode: '410101',
      description: `${params.invoiceNumber} ${params.productName}`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.taxableMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      productId: params.productId,
    },
  ];

  if (params.taxMinor > 0n) {
    lines.push({
      accountCode: '120301',
      description: `${params.invoiceNumber} GST`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.taxMinor,
      businessUnitId: params.businessUnitId,
    });
  }

  if (params.cogsMinor > 0n) {
    lines.push(
      {
        accountCode: '510205',
        description: `${params.invoiceNumber} COGS ${params.productName}`,
        debitBaseMinor: params.cogsMinor,
        creditBaseMinor: 0n,
        businessUnitId: params.businessUnitId,
        productId: params.productId,
      },
      {
        accountCode: '230101',
        description: `${params.invoiceNumber} Stock ${params.productName}`,
        debitBaseMinor: 0n,
        creditBaseMinor: params.cogsMinor,
        businessUnitId: params.businessUnitId,
        productId: params.productId,
      }
    );
  }

  return lines;
}
