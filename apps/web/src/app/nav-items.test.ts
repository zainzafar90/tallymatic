import { describe, expect, it } from 'vitest';
import { i18n } from '../i18n';
import { FALLBACK_SMART_SETTINGS, type SmartModulesDto } from '../features/settings/smart-settings.api';
import { buildNavSearch, parseNavSearch } from './nav-params';
import { ERP_NAV_MENUS, findMenuKeyForSection, getQuickCreateColumns, resolveNavHighlightSection } from './nav-items';

describe('Typed navigation params, Octal sidebar order, and Smart Settings wiring', () => {
  it('round-trips section and typed params cleanly while dropping empty values', () => {
    const qs = buildNavSearch('record-receipt', {
      customerId: 'cust-123',
      invoiceId: 'inv-456',
      action: undefined,
    });

    expect(qs).toBe('?tab=record-receipt&customerId=cust-123&invoiceId=inv-456');

    const parsed = parseNavSearch(qs);

    expect(parsed.section).toBe('record-receipt');
    expect(parsed.params).toEqual({ customerId: 'cust-123', invoiceId: 'inv-456' });
  });

  it('omits tab param when navigating to default dashboard with no params', () => {
    expect(buildNavSearch('dashboard')).toBe('');
    expect(parseNavSearch('')).toEqual({ section: 'dashboard', params: {} });
  });

  it('matches Octal top-level menu order and wires every SmartModules toggle to a sidebar item', () => {
    const tEn = i18n.getFixedT('en', 'nav');

    expect(ERP_NAV_MENUS.map((m) => tEn(m.labelKey))).toEqual([
      'Dashboard',
      'Sales',
      'Purchases',
      'Inventory',
      'Accounts',
      'Workforce',
      'Task Center',
      'Reports Center',
    ]);

    const referencedKeys = new Set<keyof SmartModulesDto>();

    for (const menu of ERP_NAV_MENUS) {
      if (menu.moduleKey) {
        referencedKeys.add(menu.moduleKey);
      }

      for (const child of menu.children ?? []) {
        if (child.moduleKey) {
          referencedKeys.add(child.moduleKey);
        }
      }
    }

    const allModuleKeys = Object.keys(FALLBACK_SMART_SETTINGS.modules) as Array<keyof SmartModulesDto>;

    for (const key of allModuleKeys) {
      expect(referencedKeys.has(key), `Smart module "${key}" must control at least one sidebar item`).toBe(true);
    }
  });

  it('places Customer Ledger under Sales and filters Quick Create by Smart Settings modules', () => {
    expect(findMenuKeyForSection('khata')).toBe('sales');
    expect(findMenuKeyForSection('purchase-orders')).toBe('purchases');
    expect(findMenuKeyForSection('inventory-adjustments')).toBe('inventory');
    expect(findMenuKeyForSection('banking-reconcile')).toBe('accounts');
    expect(findMenuKeyForSection('workforce-employees')).toBe('workforce');

    const disabledMods = { ...FALLBACK_SMART_SETTINGS.modules, priceLists: false, warranty: false };
    const cols = getQuickCreateColumns(disabledMods);
    const allItems = cols.flatMap((c) => c.items);

    expect(allItems.some((i) => i.section === 'price-lists')).toBe(false);
    const warrantyItem = (items: typeof allItems) => items.some((i) => i.labelKey === 'quickCreate.items.logWarrantyClaim');
    const enabledItems = getQuickCreateColumns({ ...FALLBACK_SMART_SETTINGS.modules, warranty: true }).flatMap((c) => c.items);

    expect(warrantyItem(allItems)).toBe(false);
    expect(warrantyItem(enabledItems)).toBe(true);

    /* Every Quick Create item must open a dedicated creation page or pass an explicit action */
    const dedicatedCreatePages = new Set(['new-invoice', 'record-receipt', 'new-supplier-bill', 'platform', 'sales-quotation-workbench']);

    for (const item of allItems) {
      const isCreateFlow = dedicatedCreatePages.has(item.section) || Boolean(item.params?.action);

      expect(isCreateFlow, `${item.labelKey} must launch a creation flow`).toBe(true);
    }
  });

  it('maps creation/detail sub-routes back to their parent sidebar entry and menu', () => {
    expect(resolveNavHighlightSection('sales-quotation-workbench')).toBe('sales-quotations');
    expect(resolveNavHighlightSection('new-invoice')).toBe('sales-invoices');
    expect(resolveNavHighlightSection('record-receipt')).toBe('sales-receipts');
    expect(resolveNavHighlightSection('sales-pipeline')).toBe('sales-orders');
    expect(resolveNavHighlightSection('new-supplier-bill')).toBe('purchases');
    expect(resolveNavHighlightSection('accounting-coa')).toBe('accounting');
    expect(findMenuKeyForSection('accounting-coa')).toBe('accounts');
    expect(findMenuKeyForSection('sales-quotation-workbench')).toBe('sales');
  });
});
