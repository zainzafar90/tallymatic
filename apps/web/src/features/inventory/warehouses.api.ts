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
  stockByLocation: Array<{ productId: string; warehouseId: string; qty: number }>;
  products: Array<{
    id: string;
    code: string;
    name: string;
    baseUomId: string | null;
    salePrice: number;
  }>;
}

export interface PageParams {
  limit: number;
  offset: number;
  q?: string;
}

export interface WarehouseLocationDto {
  id: string;
  code: string;
  name: string;
  warehouseType: string;
  isDefault: boolean;
  status: string;
  totalUnitsOnHand: number;
}

export interface WarehousesPageDto {
  totalWarehouses: number;
  totalUnitsOnHand: number;
  warehouses: WarehouseLocationDto[];
}

export interface StockTransferRowDto {
  id: string;
  transferNumber: string;
  transferDate: string;
  fromWarehouseName: string;
  toWarehouseName: string;
  productName: string;
  qtyBase: number;
  totalCost: number;
  notes: string | null;
}

export interface TransfersPageDto {
  totalTransfers: number;
  filteredTotalCost: number | null;
  transfers: StockTransferRowDto[];
}

export interface BarcodeLabelDto {
  lotId: string;
  productId: string;
  productCode: string;
  productName: string;
  barcode: string;
  lotCode: string;
  serialNumber: string | null;
  warehouseName: string;
  qtyRemaining: number;
  supplierWarrantyUntil: string | null;
  salePrice: number;
  qrPayload: string;
}

export interface LabelsPageDto {
  totalLabels: number;
  totalUnits: number;
  labels: BarcodeLabelDto[];
}

export interface StockAdjustmentsPageDto {
  totalAdjustments: number;
  filteredTotalValue: number | null;
  adjustments: StockAdjustmentRowDto[];
}

function pageQuery(p: PageParams): string {
  const qs = new URLSearchParams({ limit: String(p.limit), offset: String(p.offset) });

  if (p.q) {
    qs.set('q', p.q);
  }

  return qs.toString();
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

export function fetchWarehousesOverview(signal?: AbortSignal): Promise<WarehousesOverviewDto> {
  return requestJson<WarehousesOverviewDto>('/api/inventory/warehouses-overview', { signal });
}

export function fetchStockAdjustments(p: PageParams, signal?: AbortSignal): Promise<StockAdjustmentsPageDto> {
  return requestJson<StockAdjustmentsPageDto>(`/api/inventory/adjustments?${pageQuery(p)}`, { signal });
}

export function fetchWarehousesPage(p: PageParams, signal?: AbortSignal): Promise<WarehousesPageDto> {
  return requestJson<WarehousesPageDto>(`/api/inventory/warehouses?${pageQuery(p)}`, { signal });
}

export function fetchTransfersPage(p: PageParams, signal?: AbortSignal): Promise<TransfersPageDto> {
  return requestJson<TransfersPageDto>(`/api/inventory/transfers?${pageQuery(p)}`, { signal });
}

export function fetchLabelsPage(p: PageParams, signal?: AbortSignal): Promise<LabelsPageDto> {
  return requestJson<LabelsPageDto>(`/api/inventory/labels?${pageQuery(p)}`, { signal });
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

export function postStockTransfer({ idempotencyKey, ...payload }: Record<string, unknown> & { idempotencyKey: string }) {
  return requestJson<{ ok: boolean; transfer: { transferNumber: string; qtyBase: number } }>('/api/inventory/transfers', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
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
