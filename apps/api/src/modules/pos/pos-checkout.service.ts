import { and, eq, inArray } from 'drizzle-orm';
import { convertQtyToBaseUnits } from '@tezaccount/accounting-core';
import {
  accounts,
  products,
  productUoms,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, type PosCheckoutInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { createCombinedInvoiceInTx } from '../sales/combined-invoice.service.js';
import { recordTranchePaymentInTx } from '../tranches/tranche-payment-tx.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import {
  assertActivePosBankAccount,
  buildPosReceiptDto,
  executePosCreditSaleTx,
} from './pos-credit-sale.helper.js';
import { applyPosCartDiscountTx } from './pos-discount.helper.js';
import { selectPosCustomerTx } from './pos-prices.query.js';
import { assertPosQuote } from './pos-quote.js';

export async function runPosCheckout(
  db: TezAccountDb,
  input: PosCheckoutInput & { organizationId: string; actorId?: string; idempotencyKey?: string; legacyTotalMinor?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, legacyTotalMinor, ...payload } = input;
    const isCredit = payload.saleType === 'credit';
    const hasCreditTender = payload.tenderedMinor !== undefined
      ? BigInt(payload.tenderedMinor) > 0n
      : payload.tenderedMajor !== undefined;
    const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CASH_ON_HAND;
    const effectiveKey = payload.clientOfflineId ?? idempotencyKey;
    const requestPayload = isCredit
      ? { ...payload, bankAccountCode: hasCreditTender ? bankCode : undefined }
      : { ...payload, bankAccountCode: bankCode };
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/pos/checkout',
      idempotencyKey: effectiveKey,
      requestPayload,
      statusCode: 201,
      execute: async () => {
        const productIds = [...new Set(payload.lines.map((line) => line.productId))];
        const [acctRows, customer, prodRows, prodUomRows] = await Promise.all([
          tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
          selectPosCustomerTx(tx, organizationId, payload.customerId),
          tx.select().from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds))),
          tx.select().from(productUoms).where(and(eq(productUoms.organizationId, organizationId), inArray(productUoms.productId, productIds))),
        ]);

        if (!isCredit) {
          assertActivePosBankAccount(acctRows, bankCode);
        }

        let warehouseBranchId: string | undefined;

        if (payload.warehouseId) {
          const [wh] = await tx
            .select()
            .from(warehouses)
            .where(and(eq(warehouses.id, payload.warehouseId), eq(warehouses.organizationId, organizationId)))
            .limit(1);

          if (!wh || wh.status !== 'active') {
            throw new NotFoundError('Active POS warehouse not found');
          }

          warehouseBranchId = wh.branchId ?? undefined;

          if (wh.warehouseType === 'quarantine_claim') {
            throw new DomainError('Cannot sell stock from a quarantine claim warehouse', 400, 'QUARANTINE_SALE_FORBIDDEN');
          }
        }

        const checkoutBranchId = warehouseBranchId ?? (await resolveTenantDefaultsTx(tx, organizationId)).branchId;

        if (isCredit && !payload.customerId) {
          throw new DomainError('Select a named customer for a credit POS sale', 400, 'CREDIT_REQUIRES_CUSTOMER');
        }

        const prodById = new Map(prodRows.map((p) => [p.id, p]));
        const resolvedLines = payload.lines.map((line) => {
          const prod = prodById.get(line.productId);

          if (!prod) {
            throw new NotFoundError(`Product ${line.productId} not found`);
          }

          let qtyBase = line.qty;
          let packFactor: number | undefined;
          let packCataloguePriceMinor: bigint | undefined;

          if (line.uomId && line.uomId !== prod.baseUomId) {
            const conv = prodUomRows.find((pu) => pu.productId === prod.id && pu.uomId === line.uomId);

            if (!conv) {
              throw new DomainError(`UOM conversion missing for ${prod.name}`, 400, 'UOM_NOT_CONFIGURED');
            }

            const factor = Number(conv.conversionFactor);

            qtyBase = convertQtyToBaseUnits(line.qty, factor);
            packFactor = factor;
            packCataloguePriceMinor = conv.salePriceMinor ?? undefined;
          }

          return {
            productId: prod.id,
            uomId: line.uomId ?? prod.baseUomId ?? undefined,
            qty: line.qty,
            qtyBase,
            packFactor,
            packCataloguePriceMinor,
            unitPriceMinor: line.unitPriceMinor,
            unitPriceMajor: line.unitPriceMajor,
            discountPct: line.discountPct,
            taxRatePct: line.taxRatePct,
          };
        });
        const discountedLines = await applyPosCartDiscountTx(tx, {
          organizationId,
          customerId: customer.id,
          priceListId: payload.priceListId,
          discountType: payload.discountType,
          discountValue: payload.discountValue,
          lines: resolvedLines,
          salePricesByProductId: new Map(prodRows.map((p) => [p.id, p.salePriceMinor])),
        });

        if (isCredit) {
          return executePosCreditSaleTx(tx, {
            organizationId,
            actorId,
            payload,
            legacyTotalMinor,
            customer,
            checkoutBranchId,
            bankCode,
            acctRows,
            discountedLines,
            prodById,
          });
        }

        const { invoice, preparedLines, insertedLines } = await createCombinedInvoiceInTx(tx, {
          organizationId, actorId, warehouseId: payload.warehouseId, branchId: checkoutBranchId,
          customerId: customer.id, priceListId: payload.priceListId, invoiceDate: payload.saleDate,
          reference: payload.clientOfflineId ? `POS:${payload.clientOfflineId}` : 'POS Counter Sale',
          notes: payload.notes?.trim() || undefined,
          allowArchivedForOfflinePos: payload.capturedOffline,
          skipCreditLimitCheck: true, lines: discountedLines,
        });

        assertPosQuote(payload.acceptedQuote, invoice, preparedLines, legacyTotalMinor);

        const totalMinor = invoice.totalMinor;
        const tenderedMinor =
          payload.tenderedMinor !== undefined || payload.tenderedMajor !== undefined
            ? resolveMoneyMinor(payload.tenderedMinor, payload.tenderedMajor, 'tendered')
            : totalMinor;

        if (tenderedMinor < totalMinor) {
          throw new DomainError(
            `Tendered amount (${minorToNumber(tenderedMinor)}) is less than POS total (${minorToNumber(totalMinor)})`,
            400,
            'INSUFFICIENT_TENDER'
          );
        }

        const changeMinor = tenderedMinor - totalMinor;
        const payRes = await recordTranchePaymentInTx(tx, {
          organizationId, actorId, branchId: checkoutBranchId, customerId: customer.id, invoiceId: invoice.id,
          paymentDate: payload.saleDate, amountMinor: totalMinor.toString(), paymentMode: payload.paymentMode,
          bankAccountCode: bankCode, allocationMode: 'pro_rata',
          reference: payload.clientOfflineId ? `POS:${payload.clientOfflineId}` : invoice.invoiceNumber,
          notes: payload.notes?.trim() || undefined,
        });

        return buildPosReceiptDto({
          invoice,
          insertedLines,
          prodById,
          branchId: checkoutBranchId,
          receiptVoucherNo: payRes.voucherNo,
          saleDate: payload.saleDate,
          customerName: customer.businessName,
          saleType: 'paid',
          paymentMode: payload.paymentMode,
          clientOfflineId: payload.clientOfflineId ?? null,
          tenderedMinor,
          paidMinor: totalMinor,
          balanceDueMinor: 0n,
          changeMinor,
        });
      },
    });

    return { replayed, receipt: result };
  });
}
