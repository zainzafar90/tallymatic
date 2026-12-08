import { useQuery } from '@tanstack/react-query';
import { requestJson } from '../../../app/http-client';

export interface ProductCostInsightDto {
  productId: string;
  code: string;
  name: string;
  salePrice: number;
  catalogPurchaseCost: number;
  stockOnHand: number;
  avgCostOnHand: number | null;
  lastPurchase: {
    billId: string;
    billNumber: string;
    billDate: string;
    supplierName: string;
    qtyPurchased: number;
    unitPurchaseRate: number;
    landedCostPerUnit: number;
  } | null;
}

export function fetchProductCostInsight(productId: string): Promise<ProductCostInsightDto> {
  return requestJson<ProductCostInsightDto>(`/api/inventory/products/${encodeURIComponent(productId)}/cost-insight`);
}

export function useProductCostInsight(productId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['product-cost-insight', productId] as const,
    queryFn: () => fetchProductCostInsight(productId),
    enabled: Boolean(productId) && enabled,
    staleTime: 30_000,
    retry: false,
  });
}
