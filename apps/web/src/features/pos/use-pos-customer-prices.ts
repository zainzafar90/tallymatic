import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { minorStringToBigInt, minorToNumber } from '@tezaccount/shared';
import { toPriceListOverride } from '../sales/sales-preview.api';
import { fetchPosCustomerPrices, type PosCustomerPricesResponse } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';

export function applyCustomerPriceRates(
  cart: PosCartLine[],
  prices: PosCustomerPricesResponse['prices'] | undefined
): PosCartLine[] {
  if (!prices) {
    return cart;
  }

  let changed = false;
  const next = cart.map((line) => {
    const price = prices[line.productId];

    if (!price || (price.unitPriceMinor === line.unitPriceMinor && price.defaultDiscountBps === line.defaultDiscountBps)) {
      return line;
    }

    changed = true;

    return { ...line, ...price, unitPrice: minorToNumber(minorStringToBigInt(price.unitPriceMinor)) };
  });

  return changed ? next : cart;
}

export function usePosCustomerPrices(
  orgId: string,
  customerId: string,
  priceListChoice: string,
  cart: PosCartLine[],
  isOffline: boolean,
  defaultPriceListId?: string
) {
  const sortedIds = useMemo(() => [...new Set(cart.map((line) => line.productId))].sort(), [cart]);
  const query = useQuery({
    queryKey: ['pos-customer-prices', orgId, customerId, priceListChoice, sortedIds],
    queryFn: ({ signal }) => fetchPosCustomerPrices(customerId, sortedIds, toPriceListOverride(priceListChoice), signal),
    enabled: !isOffline && sortedIds.length > 0,
    staleTime: 30_000,
  });
  const offlineRetail = !customerId && (priceListChoice === 'standard' || (!priceListChoice && !defaultPriceListId));
  let pricingState: 'loading' | 'unavailable' | 'ready' = 'ready';

  if (cart.length > 0 && isOffline && !query.data && !offlineRetail) {
    pricingState = 'unavailable';
  } else if (cart.length > 0 && !isOffline && (!query.data || query.isFetching || query.isError)) {
    pricingState = query.isError ? 'unavailable' : 'loading';
  }

  return {
    pricedCart: applyCustomerPriceRates(cart, query.data?.prices),
    priceListId: query.data?.priceListId ?? null,
    priceListName: query.data?.priceListName ?? null,
    pricingState,
  };
}
