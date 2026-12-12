import { and, eq, inArray } from 'drizzle-orm';
import { calculateDocumentLine } from '@tezaccount/accounting-core';
import {
  businessUnits,
  customers,
  orgSmartSettings,
  products,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import {
  minorToNumber,
  mulQtyMinor,
  pctToBps,
  toMinor,
  type PreviewSalesInvoiceInput,
} from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { resolvePriceOverridesTx } from '../inventory/price-lists-helpers.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { canActorViewCostInsightTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { canOverrideInvoicePrice, loadActorInvoicePolicyTx } from './invoice-guard.helper.js';
import { resolveLinePrice } from './invoice-line-builder.js';

export async function previewSalesInvoice(
  db: TezAccountDb,
  organizationId: string,
  input: PreviewSalesInvoiceInput,
  actor?: CostActorContext
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [customer] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, organizationId)))
      .limit(1);

    if (!customer) {
      throw new NotFoundError('Customer not found');
    }

    const prodIds = [...new Set(input.lines.map((l) => l.productId))];
    const [prodRows, unitRows, resolvedPricing, balanceMap, [settingsRow], policy, canViewCost] = await Promise.all([
      tx
        .select()
        .from(products)
        .where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds))),
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
      resolvePriceOverridesTx(tx, {
        organizationId,
        customerId: customer.id,
        priceListId: input.priceListId,
        productIds: prodIds,
      }),
      queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
      tx
        .select({ preferencesJson: orgSmartSettings.preferencesJson })
        .from(orgSmartSettings)
        .where(eq(orgSmartSettings.organizationId, organizationId))
        .limit(1),
      loadActorInvoicePolicyTx(tx, organizationId, actor?.actorId),
      canActorViewCostInsightTx(tx, organizationId, actor),
    ]);
    const priceOverrides = resolvedPricing.rates;
    const canChangePrice = canOverrideInvoicePrice(actor, policy);

    const prodById = new Map(prodRows.map((p) => [p.id, p]));
    const unitById = new Map(unitRows.map((u) => [u.id, u]));

    let subtotalMinor = 0n;
    let discountMinor = 0n;
    let taxMinor = 0n;
    let totalMinor = 0n;
    const byUnit = new Map<string, bigint>();
    const previewLines: Array<{
      productId: string;
      productName: string;
      businessUnitId: string;
      businessUnitName: string;
      qty: number;
      unitPrice: number;
      priceSource: 'manual' | 'price_list' | 'catalog';
      requiredUnitPriceMinor?: string;
      belowPurchaseCost?: boolean;
      discountPct: number;
      discount: number;
      taxRatePct: number;
      tax: number;
      lineTotal: number;
    }> = [];

    for (const reqLine of input.lines) {
      const prod = prodById.get(reqLine.productId);

      if (!prod) {
        throw new NotFoundError(`Product not found: ${reqLine.productId}`);
      }

      const unitId = reqLine.businessUnitId ?? prod.defaultBusinessUnitId ?? '';
      const unit = unitById.get(unitId);
      const tierRate = priceOverrides.get(prod.id);
      const permittedPrice = tierRate?.customPriceMinor ?? prod.salePriceMinor;
      const { unitPriceMinor, priceSource } = resolveLinePrice(reqLine, permittedPrice, Boolean(tierRate));
      const suppressDiscounts = Boolean(tierRate?.overrideDiscounts && reqLine.discountPct === undefined);
      const pricing = calculateDocumentLine({
        qty: reqLine.qty,
        unitPriceMinor,
        itemDiscountBps: suppressDiscounts ? 0 : prod.itemDiscountBps,
        customerDiscountBps: suppressDiscounts ? 0 : customer.defaultDiscountBps,
        explicitLineDiscountBps:
          reqLine.discountPct !== undefined ? pctToBps(reqLine.discountPct) : undefined,
        taxRateBps: pctToBps(reqLine.taxRatePct ?? 0),
      });

      subtotalMinor += pricing.grossMinor;
      discountMinor += pricing.discountMinor;
      taxMinor += pricing.taxMinor;
      totalMinor += pricing.netTotalMinor;

      if (unitId) {
        byUnit.set(unitId, (byUnit.get(unitId) ?? 0n) + pricing.netTotalMinor);
      }

      previewLines.push({
        productId: prod.id,
        productName: prod.name,
        businessUnitId: unitId,
        businessUnitName: unit?.name ?? 'General',
        qty: reqLine.qty,
        unitPrice: minorToNumber(unitPriceMinor),
        priceSource,
        requiredUnitPriceMinor: !canChangePrice && unitPriceMinor !== permittedPrice ? permittedPrice.toString() : undefined,
        belowPurchaseCost: canViewCost
          ? pricing.grossMinor - pricing.discountMinor < mulQtyMinor(reqLine.qty, prod.purchaseCostMinor)
          : undefined,
        discountPct: pricing.appliedDiscountBps / 100,
        discount: minorToNumber(pricing.discountMinor),
        taxRatePct: reqLine.taxRatePct ?? 0,
        tax: minorToNumber(pricing.taxMinor),
        lineTotal: minorToNumber(pricing.netTotalMinor),
      });
    }

    const currentBalanceMinor = balanceMap.get(customer.id) ?? 0n;
    const inlinePaidMinor =
      input.inlineReceiptAmountMajor !== undefined ? toMinor(input.inlineReceiptAmountMajor) : 0n;
    const projectedExposureMinor = currentBalanceMinor + totalMinor - inlinePaidMinor;
    const blockZero = settingsRow?.preferencesJson?.zeroCreditLimitPolicy === 'block_credit';
    const creditLimitExceeded =
      inlinePaidMinor < totalMinor &&
      ((customer.creditLimitMinor > 0n && projectedExposureMinor > customer.creditLimitMinor) ||
        (customer.creditLimitMinor <= 0n && blockZero && projectedExposureMinor > 0n));

    return {
      customerId: customer.id,
      customerName: customer.businessName,
      priceListId: resolvedPricing.priceListId,
      priceListName: resolvedPricing.priceListName,
      customerBalance: minorToNumber(currentBalanceMinor),
      creditLimit: minorToNumber(customer.creditLimitMinor),
      projectedExposure: minorToNumber(projectedExposureMinor),
      creditLimitExceeded,
      subtotal: minorToNumber(subtotalMinor),
      discount: minorToNumber(discountMinor),
      tax: minorToNumber(taxMinor),
      total: minorToNumber(totalMinor),
      totalMinor: totalMinor.toString(),
      divisions: [...byUnit.entries()].map(([unitId, amount]) => ({
        businessUnitId: unitId,
        businessUnitName: unitById.get(unitId)?.name ?? 'General',
        amount: minorToNumber(amount),
      })),
      lines: previewLines,
    };
  });
}
