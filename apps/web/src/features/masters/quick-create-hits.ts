import type { SearchPartyHit, SearchProductHit } from './masters-search.api';
import type { ProductMasterDto } from './masters.types';
import type { QuickCreatedParty } from './quick-create-party-dialog';

export function partyHitFromCreated(party: QuickCreatedParty): SearchPartyHit {
  return {
    id: party.id,
    accountNumber: party.accountNumber,
    businessName: party.businessName,
    phone: party.phone ?? '',
    termDays: party.termDays,
    creditLimit: party.creditLimit,
    status: party.status,
  };
}

export function productHitFromCreated(product: ProductMasterDto): SearchProductHit {
  return {
    id: product.id,
    code: product.code,
    sku: product.sku,
    name: product.name,
    productType: product.productType,
    categoryId: product.categoryId ?? null,
    defaultBusinessUnitId: product.defaultBusinessUnitId,
    salePrice: product.salePrice,
    purchaseCost: product.purchaseCost,
    lowStockThreshold: product.lowStockThreshold,
    stockOnHand: 0,
    lots: [],
    status: 'active',
  };
}
