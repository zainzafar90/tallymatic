import { minorStringToBigInt, minorToDecimalString } from '@tezaccount/shared';
import { fetchPosCustomerPrices } from './pos.api';
import { computePosCartTotals } from './pos-cart-totals';
import type { QueuedPosOrder } from './pos-offline-queue';
import { applyCustomerPriceRates } from './use-pos-customer-prices';

export async function repriceQueuedOrder(order: QueuedPosOrder) {
  const { payload } = order;
  const { prices, priceListId } = await fetchPosCustomerPrices(
    payload.customerId ?? '',
    payload.lines.map((line) => line.productId),
    payload.priceListId
  );
  const cart = applyCustomerPriceRates(
    payload.lines.map((line) => ({ productId: line.productId, qty: line.qty, name: line.productId, unitPrice: 0 })),
    prices
  );
  const { quote, total } = computePosCartTotals(
    cart, payload.discountType ?? 'amount', String(payload.discountValue ?? ''), payload.lines[0]?.taxRatePct ?? 0, priceListId
  );
  const changes = quote.lines.map((line, index) => {
    const saved = payload.acceptedQuote?.lines[index]?.lineTotalMinor;
    const before = saved ? minorToDecimalString(minorStringToBigInt(saved)) + ' → ' : '';

    return `${cart[index]?.name} × ${cart[index]?.qty}    ${before}${minorToDecimalString(minorStringToBigInt(line.lineTotalMinor))}`;
  }).join('\n');
  const revised: QueuedPosOrder = {
    clientOfflineId: order.clientOfflineId,
    branchId: order.branchId,
    queuedAt: order.queuedAt,
    summaryTotal: total,
    payload: { ...payload, acceptedQuote: quote },
  };

  return { revised, changes };
}
