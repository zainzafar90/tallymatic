import { describe, expect, it } from 'vitest';
import { i18n } from '../i18n';
import { FALLBACK_SMART_SETTINGS, type SmartModulesDto } from '../features/settings/smart-settings.api';
import { buildNavUrl, parseNavUrl } from './nav-params';
import { SECTION_PATHS } from './section-paths';
import { ERP_NAV_MENUS, findMenuKeyForSection, getQuickCreateColumns, resolveNavHighlightSection, SECTION_LABELS } from './nav-items';

describe('Typed navigation params, familiar sidebar order, and Smart Settings wiring', () => {
  it('round-trips section and typed params cleanly while dropping empty values', () => {
    const url = buildNavUrl('record-receipt', {
      customerId: 'cust-123',
      invoiceId: 'inv-456',
      action: undefined,
    });

    expect(url).toBe('/sales/receipts/new?customerId=cust-123&invoiceId=inv-456');

    const [path, search] = url.split('?');
    const parsed = parseNavUrl(path ?? '', `?${search ?? ''}`);

    expect(parsed).toEqual({ section: 'record-receipt', params: { customerId: 'cust-123', invoiceId: 'inv-456' }, isLegacy: false });
  });

  it('preserves a Purchases search and date range when switching registers', () => {
    const params = { q: 'supplier & co', fromDate: '2026-07-01', toDate: '2026-08-31' };
    const url = new URL(buildNavUrl('purchase-payments', params), 'https://example.test');

    expect(parseNavUrl(url.pathname, url.search)).toEqual({ section: 'purchase-payments', params, isLegacy: false });
  });

  it('maps every section to a unique path and back', () => {
    const paths = Object.values(SECTION_PATHS);

    expect(new Set(paths).size).toBe(paths.length);

    for (const [section, path] of Object.entries(SECTION_PATHS)) {
      expect(parseNavUrl(path, '').section).toBe(section);
      expect(parseNavUrl(`${path}/`, '').section).toBe(section);
    }
  });

  it('serves the dashboard at root and sends unknown paths there', () => {
    expect(buildNavUrl('dashboard')).toBe('/');
    expect(parseNavUrl('/', '')).toEqual({ section: 'dashboard', params: {}, isLegacy: false });
    expect(parseNavUrl('/nope', '').section).toBe('dashboard');
  });

  it('still opens old ?tab= links and flags them for rewrite', () => {
    expect(parseNavUrl('/', '?tab=sales-invoices&customerId=c1')).toEqual({ section: 'sales-invoices', params: { customerId: 'c1' }, isLegacy: true });
  });

  it('orders top-level menus and children exactly as the familiar accounting layout', () => {
    const tEn = i18n.getFixedT('en', 'nav');
    const allOn = FALLBACK_SMART_SETTINGS.modules;
    const labels = (key: string) =>
      (ERP_NAV_MENUS.find((m) => m.key === key)?.children ?? [])
        .filter((c) => !c.moduleKey || allOn[c.moduleKey])
        .map((c) => tEn(c.labelKey));

    expect(ERP_NAV_MENUS.map((m) => tEn(m.labelKey))).toEqual([
      'Dashboard', 'POS', 'Sales', 'Purchases', 'Inventory', 'Ledger', 'Accounts', 'Reports',
    ]);
    expect(ERP_NAV_MENUS.find((m) => m.key === 'pos')?.directSection).toBe('pos');
    expect(labels('sales')).toEqual(['Invoices', 'Receipts', 'Returns & Claims', 'All Sales', 'Quotations', 'Orders']);
    expect(labels('purchases')).toEqual(['Bills', 'Payments', 'All Purchases', 'Purchase Orders']);
    expect(labels('inventory')).toEqual(['Products', 'Stock Transfer', 'Adjustments', 'Price Lists', 'Warranty & Claims']);
    expect(labels('khata')).toEqual(['Customers', 'Suppliers']);
    expect(tEn('sections.khata')).toBe('Customer Ledger');
    expect(tEn('sections.purchase-suppliers')).toBe('Supplier Ledger');
    expect(labels('accounts')).toEqual(['Cash & Bank', 'Journals', 'Chart of Accounts', 'Tax', 'PDC', 'Workforce']);
  });

  it('gates optional children by module and never gates Khata on divisions', () => {
    const gated = (key: string) => ERP_NAV_MENUS.find((m) => m.key === key)?.children?.map((c) => c.moduleKey);

    expect(ERP_NAV_MENUS.find((m) => m.key === 'khata')?.moduleKey).toBeUndefined();
    expect(gated('khata')).toEqual([undefined, undefined]);
    expect(gated('sales')).toEqual([undefined, undefined, undefined, undefined, 'quotations', 'orders']);
    expect(gated('purchases')).toEqual([undefined, undefined, undefined, 'purchaseOrders']);
    expect(gated('accounts')).toContain('pdc');
    expect(ERP_NAV_MENUS.find((m) => m.key === 'pos')?.moduleKey).toBe('pos');
  });

  it('defaults the new smart modules on and wires every nav-owned module to an item', () => {
    const modules = FALLBACK_SMART_SETTINGS.modules;
    const referenced = new Set<keyof SmartModulesDto>();

    expect([modules.quotations, modules.orders, modules.purchaseOrders, modules.pdc]).toEqual([true, true, true, true]);

    for (const menu of ERP_NAV_MENUS) {
      if (menu.moduleKey) {
        referenced.add(menu.moduleKey);
      }

      for (const child of menu.children ?? []) {
        if (child.moduleKey) {
          referenced.add(child.moduleKey);
        }
      }
    }

    const insideScreens = new Set<keyof SmartModulesDto>(['divisions', 'chequePrinting']);

    for (const key of Object.keys(modules) as Array<keyof SmartModulesDto>) {
      expect(referenced.has(key) || insideScreens.has(key), `Smart module "${key}" must control a sidebar item`).toBe(true);
    }
  });

  it('redirects orphan sections to canonical pages', () => {
    expect(parseNavUrl('/', '?tab=masters')).toEqual({ section: 'inventory-products', params: {}, isLegacy: true });
    expect(parseNavUrl('/', '?tab=sales-pipeline')).toEqual({ section: 'sales-orders', params: {}, isLegacy: true });
    expect(parseNavUrl('/', '?tab=platform')).toEqual({ section: 'settings', params: { settingsTab: 'import-plan' }, isLegacy: true });
  });

  it('opens the right menu for moved sub-views and shows one Chart of Accounts breadcrumb', () => {
    expect(findMenuKeyForSection('banking-reconcile')).toBe('accounts');
    expect(findMenuKeyForSection('banking-transfers')).toBe('accounts');
    expect(findMenuKeyForSection('workforce-recurring')).toBe('accounts');
    expect(findMenuKeyForSection('inventory-barcodes')).toBe('inventory');
    expect(SECTION_LABELS['accounting-coa'].groupKey).toBe('groups.accounts');
    expect(ERP_NAV_MENUS.filter((m) => m.children?.some((c) => c.id === 'accounting-coa'))).toHaveLength(1);
  });

  it('places Khata and filters Quick Create by Smart Settings modules', () => {
    expect(findMenuKeyForSection('khata')).toBe('khata');
    expect(findMenuKeyForSection('purchase-orders')).toBe('purchases');
    expect(findMenuKeyForSection('inventory-adjustments')).toBe('inventory');
    expect(findMenuKeyForSection('banking-reconcile')).toBe('accounts');
    expect(findMenuKeyForSection('workforce-employees')).toBe('accounts');

    const disabledMods = { ...FALLBACK_SMART_SETTINGS.modules, priceLists: false, warranty: false };
    const cols = getQuickCreateColumns(disabledMods);
    const allItems = cols.flatMap((c) => c.items);

    expect(allItems.some((i) => i.section === 'price-lists')).toBe(false);
    const warrantyItem = (items: typeof allItems) => items.some((i) => i.labelKey === 'quickCreate.items.logWarrantyClaim');
    const enabledItems = getQuickCreateColumns({ ...FALLBACK_SMART_SETTINGS.modules, warranty: true }).flatMap((c) => c.items);

    expect(warrantyItem(allItems)).toBe(false);
    expect(warrantyItem(enabledItems)).toBe(true);

    /* Every Quick Create item must open a dedicated creation page or pass an explicit action */
    const dedicatedCreatePages = new Set(['new-invoice', 'record-receipt', 'new-supplier-bill', 'settings', 'sales-quotation-workbench']);

    for (const item of allItems) {
      const isCreateFlow = dedicatedCreatePages.has(item.section) || Boolean(item.params?.action);

      expect(isCreateFlow, `${item.labelKey} must launch a creation flow`).toBe(true);
    }
  });

  it('maps creation/detail sub-routes back to their parent sidebar entry and menu', () => {
    expect(resolveNavHighlightSection('sales-quotation-workbench')).toBe('sales-quotations');
    expect(resolveNavHighlightSection('new-invoice')).toBe('sales-invoices');
    expect(resolveNavHighlightSection('record-receipt')).toBe('sales-receipts');
    expect(resolveNavHighlightSection('new-supplier-bill')).toBe('purchases');
    expect(resolveNavHighlightSection('accounting-coa')).toBe('accounting-coa');
    expect(findMenuKeyForSection('accounting-coa')).toBe('accounts');
    expect(findMenuKeyForSection('sales-quotation-workbench')).toBe('sales');
  });
});
