import { requestJson } from '../../app/http-client';

export interface WarehousesOverviewDto {
  today: string;
  warehouses: Array<{
    id: string;
    code: string;
    name: string;
    warehouseType: string;
    isDefault: boolean;
    status: string;
    totalUnitsOnHand: number;
  }>;
  uoms: Array<{ id: string; code: string; name: string }>;
  productUoms: Array<{
    id: string;
    productId: string;
    productName: string;
    uomId: string;
    uomCode: string;
    conversionFactor: number;
    salePrice: number | null;
  }>;
  transfers: Array<{
    id: string;
    transferNumber: string;
    transferDate: string;
    fromWarehouseName: string;
    toWarehouseName: string;
    productName: string;
    qtyBase: number;
    totalCost: number;
    notes: string | null;
  }>;
  products: Array<{
    id: string;
    code: string;
    name: string;
    baseUomId: string | null;
    salePrice: number;
  }>;
  labels: Array<{
    lotId: string;
    productId: string;
    productCode: string;
    productName: string;
    barcode: string;
    lotCode: string;
    warehouseName: string;
    qtyRemaining: number;
    supplierWarrantyUntil: string | null;
    salePrice: number;
    qrPayload: string;
  }>;
}

export interface StockAdjustmentRowDto {
  id: string;
  voucherNo: string;
  direction: 'in' | 'out';
  date: string;
  productName: string;
  reference: string;
  value: number | null;
}

export function fetchWarehousesOverview(): Promise<WarehousesOverviewDto> {
  return requestJson<WarehousesOverviewDto>('/api/inventory/warehouses-overview');
}

export function fetchStockAdjustments(): Promise<{ adjustments: StockAdjustmentRowDto[] }> {
  return requestJson<{ adjustments: StockAdjustmentRowDto[] }>('/api/inventory/adjustments');
}

export function postWarehouse(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>('/api/inventory/warehouses', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchWarehouse(id: string, payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>(`/api/inventory/warehouses/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function postStockAdjustment(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean; voucherNo: string }>('/api/inventory/adjustments', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postStockTransfer(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean; transfer: { transferNumber: string; qtyBase: number } }>('/api/inventory/transfers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function postUom(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>('/api/inventory/uoms', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function postProductUom(productId: string, payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>(`/api/inventory/products/${productId}/uoms`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
