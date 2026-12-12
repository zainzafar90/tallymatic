import type { WarrantyCapPolicy } from '@tezaccount/shared';
import type { MasterEntityTab } from './master-create-drawer';
import type {
  BusinessUnitMasterDto,
  CustomerMasterDto,
  EditableMasterRecord,
  MastersOverviewDto,
  ProductMasterDto,
  SupplierMasterDto,
} from './masters.types';

export interface MasterFormState {
  name: string;
  code: string;
  phone: string;
  customFields: string[];
  email: string;
  billingAddress: string;
  ntn: string;
  stn: string;
  defaultDiscountPct: string;
  priceListId: string;
  termDays: string;
  creditOrSale: string;
  purchaseCost: string;
  lowStockThreshold: string;
  categoryId: string;
  productType: 'stock' | 'service' | 'assembly';
  barcode: string;
  hsCode: string;
  preferredSupplierId: string;
  trackShelfExpiry: boolean;
  trackSerials: boolean;
  supplierWarrantyDays: string;
  customerWarrantyDays: string;
  unitId: string;
  cashAccountId: string;
  priorityRank: string;
  colorHex: string;
  capPolicy: WarrantyCapPolicy;
}

export function buildInitialMasterState(
  entity: MasterEntityTab,
  data: MastersOverviewDto,
  rec?: EditableMasterRecord
): MasterFormState {
  const base: MasterFormState = {
    customFields: Array.from({ length: 4 }, (_, index) =>
      rec && 'customFields' in rec ? rec.customFields?.[index] ?? '' : ''),
    name: '', code: '', phone: '', email: '', billingAddress: '', ntn: '', stn: '',
    defaultDiscountPct: '0', priceListId: '', termDays: '0', creditOrSale: '0', purchaseCost: '0',
    lowStockThreshold: '0', categoryId: '', productType: 'stock', barcode: '', hsCode: '',
    preferredSupplierId: '', trackShelfExpiry: false, trackSerials: false, supplierWarrantyDays: '90', customerWarrantyDays: '30',
    unitId: data.businessUnits[0]?.id ?? '', cashAccountId: '', priorityRank: '100',
    colorHex: '#0F766E', capPolicy: 'capped_by_supplier',
  };

  if (!rec) {
    return base;
  }

  if (entity === 'customers') {
    const c = rec as CustomerMasterDto;

    return {
      ...base, name: c.businessName, phone: c.phone ?? '', email: c.email ?? '',
      billingAddress: c.billingAddress ?? '', ntn: c.ntn ?? '', stn: c.stn ?? '',
      defaultDiscountPct: String(c.defaultDiscountPct ?? 0), priceListId: c.priceListId ?? '',
      termDays: String(c.termDays), creditOrSale: String(c.creditLimit),
    };
  }

  if (entity === 'suppliers') {
    const s = rec as SupplierMasterDto;

    return {
      ...base, name: s.businessName, phone: s.phone ?? '', email: s.email ?? '',
      billingAddress: s.billingAddress ?? '', ntn: s.ntn ?? '', stn: s.stn ?? '',
      termDays: String(s.termDays), supplierWarrantyDays: String(s.defaultSupplierWarrantyDays ?? 0),
    };
  }

  if (entity === 'products') {
    const p = rec as ProductMasterDto;

    return {
      ...base, name: p.name, code: p.code, barcode: p.barcode ?? '', hsCode: p.hsCode ?? '',
      productType: (p.productType === 'service' || p.productType === 'assembly') ? p.productType : 'stock',
      preferredSupplierId: p.preferredSupplierId ?? '', trackShelfExpiry: Boolean(p.trackShelfExpiry), trackSerials: Boolean(p.trackSerials),
      creditOrSale: String(p.salePrice), purchaseCost: String(p.purchaseCost),
      lowStockThreshold: String(p.lowStockThreshold), categoryId: p.categoryId ?? '',
      unitId: p.defaultBusinessUnitId ?? base.unitId, capPolicy: p.warrantyCapPolicy,
      supplierWarrantyDays: String(p.defaultSupplierWarrantyDays ?? 0), customerWarrantyDays: String(p.defaultCustomerWarrantyDays ?? 0),
    };
  }

  const u = rec as BusinessUnitMasterDto;

  return { ...base, name: u.name, code: u.code, priorityRank: String(u.priorityRank), colorHex: u.colorHex, cashAccountId: u.defaultCashAccountId ?? '' };
}
