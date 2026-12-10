import type { TFunction } from 'i18next';
import { hasAnySessionPermission, type SessionResponse } from '../features/auth/auth.api';
import type { MastersSearchResponse, SearchPartyHit, SearchProductHit } from '../features/masters/masters-search.api';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { getQuickCreateColumns, SECTION_LABELS, type AppSection, type NavParams, type SectionLabel } from './nav-items';

export interface PaletteEntry {
  key: string;
  section: AppSection;
  params?: NavParams;
  label: string;
  badge: string;
}

export interface PaletteSearchHits {
  customers?: MastersSearchResponse<SearchPartyHit>;
  suppliers?: MastersSearchResponse<SearchPartyHit>;
  products?: MastersSearchResponse<SearchProductHit>;
}

/* Create pages already appear as Create entries */
const CREATE_PAGE_SECTIONS = new Set<AppSection>([
  'new-invoice',
  'record-receipt',
  'new-supplier-bill',
  'sales-quotation-workbench',
]);

export function buildPaletteEntries(
  modules: SmartModulesDto,
  t: TFunction<'nav'>,
  session?: SessionResponse | null
): PaletteEntry[] {
  const createItems: PaletteEntry[] = getQuickCreateColumns(modules, session).flatMap((col) =>
    col.items.map((item) => ({
      key: `create-${item.labelKey}`,
      section: item.section,
      params: item.params,
      label: t(item.labelKey),
      badge: t('palette.badgeCreate'),
    }))
  );

  const navItems: PaletteEntry[] = (Object.entries(SECTION_LABELS) as Array<[AppSection, SectionLabel]>)
    .filter(
      ([section, meta]) =>
        !CREATE_PAGE_SECTIONS.has(section) &&
        (!meta.moduleKey || modules[meta.moduleKey]) &&
        (!session || !meta.viewResources || hasAnySessionPermission(session, meta.viewResources, 'view'))
    )
    .map(([section, meta]) => ({
      key: `nav-${section}`,
      section,
      label: t('palette.entry', { group: t(meta.groupKey), title: t(meta.titleKey) }),
      badge: t('palette.badgeGoTo'),
    }));

  return [...createItems, ...navItems];
}

export function buildSearchEntries(hits: PaletteSearchHits, t: TFunction<'nav'>): PaletteEntry[] {
  const customers = (hits.customers?.items ?? []).map((p) => ({
    key: `customer-${p.id}`,
    section: 'sales-customers' as const,
    params: { customerId: p.id },
    label: `${p.businessName} · ${p.accountNumber}`,
    badge: t('palette.badgeCustomer'),
  }));
  const suppliers = (hits.suppliers?.items ?? []).map((p) => ({
    key: `supplier-${p.id}`,
    section: 'purchase-suppliers' as const,
    params: { supplierId: p.id },
    label: `${p.businessName} · ${p.accountNumber}`,
    badge: t('palette.badgeSupplier'),
  }));
  const products = (hits.products?.items ?? []).map((p) => ({
    key: `product-${p.id}`,
    section: 'inventory-products' as const,
    label: `${p.name} · ${p.sku ?? p.code}`,
    badge: t('palette.badgeProduct'),
  }));

  return [...customers, ...suppliers, ...products];
}
