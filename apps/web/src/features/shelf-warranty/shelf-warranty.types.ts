import type { LotSeverity } from '../khata/khata.types';

export interface ShelfWarrantyLotItem {
  id: string;
  serialNumber?: string | null;
  lotCode: string;
  warehouseId: string;
  warehouseName?: string;
  warehouseType: string;
  productId: string;
  productName: string;
  businessUnitName: string;
  supplierId?: string | null;
  supplierName: string;
  sourceDocType?: string | null;
  sourceDocNumber?: string | null;
  linkedClaimId?: string | null;
  linkedClaimNumber?: string | null;
  linkedClaimOpen?: boolean;
  receivedDate: string;
  qtyRemaining: number;
  unitCost: number;
  stockValue: number;
  supplierWarrantyUntil: string | null;
  shelfExpiryDate: string | null;
  severity: LotSeverity;
  supplierDaysRemaining: number | null;
  physicalDaysRemaining: number | null;
  ifSoldTodayClaimExpiresAt: string | null;
  ifSoldTodayWarning: string | null;
}

export interface ShelfWarrantyClaimItem {
  id: string;
  claimNumber: string;
  claimDate: string;
  productName: string;
  businessUnitName: string;
  serialNumber?: string | null;
  lotCode: string | null;
  replacementLots?: Array<{ lotId: string; lotCode: string; serialNumber: string | null; qty: number }>;
  qty: number;
  supplierId?: string | null;
  supplierName?: string | null;
  customerName?: string | null;
  sourceInvoiceNumber?: string | null;
  quarantineLotId?: string | null;
  resolution: string;
  approvedAmount: number;
  unitCost: number;
  eligibilityStatus: string;
  eligibilitySummary: string;
  supplierRmaStatus: string;
  interUnitClearings: Array<{ fromUnitName: string; toUnitName: string; amount: number }>;
  reason: string;
  notes?: string | null;
}

export interface ShelfWarrantyResponse {
  lots: ShelfWarrantyLotItem[];
  claims: ShelfWarrantyClaimItem[];
  totalClaims: number;
  filteredApprovedTotal: number;
}
