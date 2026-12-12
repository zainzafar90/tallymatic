import { eq } from 'drizzle-orm';
import {
  orgSmartSettings,
  type accounts,
  type customers,
  type products,
  type salesInvoiceLines,
  type salesInvoices,
  type TezAccountTx,
} from '@tezaccount/db';
import { isWalkInCustomerName, minorToDecimalString, minorToNumber, type PosCheckoutInput, type PosSaleType } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { createCombinedInvoiceInTx } from '../sales/combined-invoice.service.js';
import type { InvoiceLineRequest } from '../sales/invoice-line-builder.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import { assertPosQuote } from './pos-quote.js';

type AccountRow = typeof accounts.$inferSelect;
type CustomerRow = typeof customers.$inferSelect;
type ProductRow = typeof products.$inferSelect;
type InvoiceRow = typeof salesInvoices.$inferSelect;
type InvoiceLineRow = typeof salesInvoiceLines.$inferSelect;

export interface PosReceiptItemDto {
  productName: string;
  qty: number;
  qtyBase: number;
  lineTotal: number;
  claimExpiresAt: string | null;
}

export type PosReceiptDto = {
  invoiceId: string;
  invoiceNumber: string;
  branchId: string;
  receiptVoucherNo: string | null;
  saleDate: string;
  dueDate: string;
  customerName: string;
  saleType: PosSaleType;
  paymentMode: string;
  clientOfflineId: string | null;
  subtotal: number;
  discount: number;
  total: number;
  totalMinor: string;
  paid: number;
  paidMinor: string;
  balanceDue: number;
  balanceDueMinor: string;
  tendered: number;
  change: number;
  notes: string;
  items: PosReceiptItemDto[];
};

export interface BuildPosReceiptParams {
  invoice: InvoiceRow;
  insertedLines: InvoiceLineRow[];
  prodById: Map<string, ProductRow>;
  branchId: string;
  receiptVoucherNo: string | null;
  saleDate: string;
  customerName: string;
  saleType: PosSaleType;
  paymentMode: string;
  clientOfflineId: string | null;
  tenderedMinor: bigint;
  paidMinor: bigint;
  balanceDueMinor: bigint;
  changeMinor: bigint;
}

export function buildPosReceiptDto(params: BuildPosReceiptParams): PosReceiptDto {
  const { invoice, insertedLines, prodById } = params;

  return {
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    branchId: params.branchId,
    receiptVoucherNo: params.receiptVoucherNo,
    saleDate: params.saleDate,
    dueDate: invoice.dueDate,
    customerName: params.customerName,
    saleType: params.saleType,
    paymentMode: params.paymentMode,
    clientOfflineId: params.clientOfflineId,
    subtotal: minorToNumber(invoice.subtotalMinor),
    discount: minorToNumber(invoice.discountMinor),
    total: minorToNumber(invoice.totalMinor),
    totalMinor: invoice.totalMinor.toString(),
    paid: minorToNumber(params.paidMinor),
    paidMinor: params.paidMinor.toString(),
    balanceDue: minorToNumber(params.balanceDueMinor),
    balanceDueMinor: params.balanceDueMinor.toString(),
    tendered: minorToNumber(params.tenderedMinor),
    change: minorToNumber(params.changeMinor),
    notes: invoice.notes ?? '',
    items: insertedLines.map((l) => ({
      productName: prodById.get(l.productId)?.name ?? 'Item',
      qty: Number(l.qtyUom),
      qtyBase: Number(l.qtyBase),
      lineTotal: minorToNumber(l.lineTotalMinor),
      claimExpiresAt: l.claimExpiresAt,
    })),
  };
}

export function assertActivePosBankAccount(acctRows: AccountRow[], bankCode: string): void {
  const bank = acctRows.find((a) => a.code === bankCode);

  if (!bank || !bank.isBankOrCash || bank.status !== 'active' || !bank.allowPaymentReceipt) {
    throw new DomainError(`Invalid POS bank/till nominal ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
  }
}

export interface ExecutePosCreditSaleParams {
  organizationId: string;
  actorId?: string;
  payload: PosCheckoutInput;
  legacyTotalMinor?: string;
  customer: CustomerRow;
  checkoutBranchId: string;
  bankCode: string;
  acctRows: AccountRow[];
  discountedLines: InvoiceLineRequest[];
  prodById: Map<string, ProductRow>;
}

export async function executePosCreditSaleTx(
  tx: TezAccountTx,
  params: ExecutePosCreditSaleParams
): Promise<PosReceiptDto> {
  const { organizationId, actorId, payload, customer, checkoutBranchId, bankCode, acctRows, discountedLines, prodById } = params;
  const [settingsRow] = await tx
    .select({ preferencesJson: orgSmartSettings.preferencesJson })
    .from(orgSmartSettings)
    .where(eq(orgSmartSettings.organizationId, organizationId))
    .limit(1);

  if (settingsRow?.preferencesJson?.allowPosCreditSales === false) {
    throw new DomainError('Credit sales via POS are disabled in organization settings', 403, 'POS_CREDIT_DISABLED');
  }

  if (isWalkInCustomerName(customer.businessName)) {
    throw new DomainError('Walk-in / cash counter customers cannot buy on credit; select a named customer', 400, 'CREDIT_REQUIRES_CUSTOMER');
  }

  if (customer.status !== 'active') {
    throw new DomainError('Cannot post a credit sale for an inactive customer', 400, 'INACTIVE_CUSTOMER');
  }

  const hasTender = payload.tenderedMinor !== undefined || payload.tenderedMajor !== undefined;
  const tenderedMinor = hasTender ? resolveMoneyMinor(payload.tenderedMinor, payload.tenderedMajor, 'tendered') : 0n;

  if (tenderedMinor < 0n) {
    throw new DomainError('Amount received cannot be negative', 400, 'INVALID_TENDER');
  }

  if (tenderedMinor > 0n) {
    assertActivePosBankAccount(acctRows, bankCode);
  }

  const reference = payload.clientOfflineId ? `POS:${payload.clientOfflineId}` : 'POS Counter Sale';
  const notes = payload.notes?.trim() || undefined;
  const { invoice, preparedLines, insertedLines, inlineReceiptResult } = await createCombinedInvoiceInTx(tx, {
    organizationId, actorId, warehouseId: payload.warehouseId, branchId: checkoutBranchId,
    customerId: customer.id, priceListId: payload.priceListId, invoiceDate: payload.saleDate, reference, notes,
    overrideCreditLimit: Boolean(payload.overrideCreditLimit),
    skipCreditLimitCheck: false,
    inlineReceipt: tenderedMinor > 0n
      ? { amountMajor: minorToDecimalString(tenderedMinor), paymentMode: payload.paymentMode, bankAccountCode: bankCode, reference, notes }
      : undefined,
    lines: discountedLines,
  });

  assertPosQuote(payload.acceptedQuote, invoice, preparedLines, params.legacyTotalMinor);

  if (invoice.totalMinor <= 0n) {
    throw new DomainError('Credit POS sale total must be greater than zero', 400, 'ZERO_TOTAL_CREDIT_SALE');
  }

  if (tenderedMinor > invoice.totalMinor) {
    throw new DomainError(
      `Amount received (${minorToNumber(tenderedMinor)}) exceeds POS total (${minorToNumber(invoice.totalMinor)}); use Cash, Card or Wallet instead`,
      400,
      'TENDER_EXCEEDS_TOTAL'
    );
  }

  const balanceDueMinor = invoice.totalMinor - tenderedMinor;

  return buildPosReceiptDto({
    invoice,
    insertedLines,
    prodById,
    branchId: checkoutBranchId,
    receiptVoucherNo: inlineReceiptResult?.voucherNo ?? null,
    saleDate: payload.saleDate,
    customerName: customer.businessName,
    saleType: balanceDueMinor > 0n ? 'credit' : 'paid',
    paymentMode: payload.paymentMode,
    clientOfflineId: payload.clientOfflineId ?? null,
    tenderedMinor,
    paidMinor: tenderedMinor,
    balanceDueMinor,
    changeMinor: 0n,
  });
}
