import type { WarrantyCapPolicy } from '@tezaccount/shared';

export interface CustomerMasterDto {
  customFields?: string[];
  id: string;
  accountNumber: string;
  businessName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  billingAddress: string | null;
  termDays: number;
  creditLimitMinor: string;
  creditLimit: number;
  defaultDiscountPct: number;
  ntn?: string | null;
  stn?: string | null;
  isTaxFiler: boolean;
  liveKhataToken: string | null;
  linkedSupplierId: string | null;
  priceListId?: string | null;
  status: string;
}

export interface SupplierMasterDto {
  customFields?: string[];
  id: string;
  accountNumber: string;
  businessName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  billingAddress?: string | null;
  termDays: number;
  defaultWhtRateCode: string | null;
  defaultSupplierWarrantyDays: number | null;
  ntn?: string | null;
  stn?: string | null;
  isTaxFiler: boolean;
  linkedCustomerId: string | null;
  status: string;
}

export interface ProductMasterDto {
  customFields?: string[];
  id: string;
  code: string;
  sku: string | null;
  barcode?: string | null;
  hsCode?: string | null;
  name: string;
  productType: string;
  categoryId?: string | null;
  defaultBusinessUnitId: string | null;
  baseUomId: string | null;
  salePriceMinor: string;
  salePrice: number;
  purchaseCostMinor: string;
  purchaseCost: number;
  lowStockThreshold: number;
  stockOnHand: number;
  preferredSupplierId?: string | null;
  trackShelfExpiry?: boolean;
  trackSerials?: boolean;
  defaultShelfLifeDays: number | null;
  defaultSupplierWarrantyDays: number | null;
  defaultCustomerWarrantyDays: number | null;
  warrantyCapPolicy: WarrantyCapPolicy;
  supplierWarrantyBufferDays: number;
  status: string;
}

export interface BusinessUnitMasterDto {
  id: string;
  code: string;
  name: string;
  colorHex: string;
  priorityRank: number;
  defaultCashAccountId: string | null;
  isDefault: boolean;
  status: string;
}

export interface CategoryMasterDto {
  id: string;
  name: string;
  parentId?: string | null;
  path?: string;
  depth?: number;
  status: string;
  productCount?: number;
  subtreeProductCount?: number;
  fullPathName?: string;
  hasChildren?: boolean;
}

export interface BankAccountOptionDto {
  id: string;
  code: string;
  name: string;
  allowPaymentReceipt: boolean;
}

export type EditableMasterRecord =
  | CustomerMasterDto
  | SupplierMasterDto
  | ProductMasterDto
  | BusinessUnitMasterDto;

export interface PriceListOptionDto {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface MastersOverviewDto {
  totals?: { products: number; customers: number; suppliers: number };
  customers: CustomerMasterDto[];
  suppliers: SupplierMasterDto[];
  products: ProductMasterDto[];
  categories: CategoryMasterDto[];
  businessUnits: BusinessUnitMasterDto[];
  bankAccounts: BankAccountOptionDto[];
  uoms: Array<{ id: string; code: string; name: string }>;
  priceLists?: PriceListOptionDto[];
}
