import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toPriceListOverride } from '../sales/sales-preview.api';
import { fetchPosCustomerPrices, fetchPosPriceListRates } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';

export function applyCustomerPriceRates(
  cart: PosCartLine[],
  rates: Record<string, number> | undefined
): PosCartLine[] {
  if (!rates) {
    return cart;
  }

  let changed = false;
  const next = cart.map((line) => {
    const customPrice = rates[line.productId];

    if (customPrice === undefined || customPrice === line.unitPrice) {
      return line;
    }

    changed = true;

    return { ...line, unitPrice: customPrice };
  });

  return changed ? next : cart;
}

export function usePosCustomerPrices(
  customerId: string,
  priceListChoice: string,
  cart: PosCartLine[],
  isOffline: boolean,
  defaultPriceListId?: string
) {
  const sortedIds = useMemo(
    () => [...new Set(cart.map((line) => line.productId))].sort(),
    [cart]
  );
  const priceListOverride = toPriceListOverride(priceListChoice);
  const effectiveWalkInListId = priceListOverride === undefined ? defaultPriceListId : priceListOverride;
  const isForcedStandard = priceListOverride === null;
  const canQuery =
    !isOffline &&
    !isForcedStandard &&
    sortedIds.length > 0 &&
    (Boolean(customerId) || Boolean(effectiveWalkInListId));

  const query = useQuery({
    queryKey: [
      'pos-customer-prices',
      customerId,
      priceListChoice || (defaultPriceListId ?? ''),
      sortedIds.join(','),
    ],
    queryFn: ({ signal }) => {
      if (customerId) {
        return fetchPosCustomerPrices(customerId, sortedIds, priceListOverride, signal);
      }

      return fetchPosPriceListRates(effectiveWalkInListId ?? '', sortedIds, signal);
    },
    enabled: canQuery,
    staleTime: 30_000,
  });

  return useMemo(
    () => ({
      pricedCart: isForcedStandard ? cart : applyCustomerPriceRates(cart, query.data?.rates),
      priceListName: isForcedStandard ? null : (query.data?.priceListName ?? null),
    }),
    [cart, isForcedStandard, query.data]
  );
}
