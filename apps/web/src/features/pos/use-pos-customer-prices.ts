import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchPosCustomerPrices } from './pos.api';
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
  cart: PosCartLine[],
  isOffline: boolean
) {
  const sortedIds = useMemo(
    () => [...new Set(cart.map((line) => line.productId))].sort(),
    [cart]
  );
  const query = useQuery({
    queryKey: ['pos-customer-prices', customerId, sortedIds.join(',')],
    queryFn: ({ signal }) => fetchPosCustomerPrices(customerId, sortedIds, signal),
    enabled: Boolean(customerId) && sortedIds.length > 0 && !isOffline,
    staleTime: 30_000,
  });

  return useMemo(
    () => ({
      pricedCart: applyCustomerPriceRates(cart, query.data?.rates),
      priceListName: query.data?.priceListName ?? null,
    }),
    [cart, query.data]
  );
}
