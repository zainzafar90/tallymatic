import type { JournalLineInput } from '@tezaccount/accounting-core';
import type { MinorUnits } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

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
  stockCostByUnit: ReadonlyMap<string, MinorUnits>;
}

export function buildInvoiceLineJournalLines(params: InvoiceLineJournalParams): JournalLineInput[] {
  const lines: JournalLineInput[] = [];

  if (params.netTotalMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `${params.invoiceNumber} ${params.productName}`,
      debitBaseMinor: params.netTotalMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      productId: params.productId,
    });
  }

  if (params.taxableMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.SALES_INCOME,
      description: `${params.invoiceNumber} ${params.productName}`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.taxableMinor,
      businessUnitId: params.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      productId: params.productId,
    });
  }

  if (params.taxMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.GST_CONTROL,
      description: `${params.invoiceNumber} GST`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.taxMinor,
      businessUnitId: params.businessUnitId,
    });
  }

  if (params.cogsMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.COGS,
      description: `${params.invoiceNumber} COGS ${params.productName}`,
      debitBaseMinor: params.cogsMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      productId: params.productId,
    });

    for (const [businessUnitId, creditBaseMinor] of params.stockCostByUnit) {
      lines.push({
        accountCode: NOMINAL_CODES.STOCK,
        description: `${params.invoiceNumber} Stock ${params.productName}`,
        debitBaseMinor: 0n,
        creditBaseMinor,
        businessUnitId,
        productId: params.productId,
      });
    }
  }

  return lines;
}
