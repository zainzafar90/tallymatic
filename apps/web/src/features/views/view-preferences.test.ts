import { describe, expect, it } from 'vitest';
import { readColumns, readViews, REGISTERS, viewStorageKey, visibleWidgets, WIDGETS } from './view-preferences';

describe('Browser view preferences', () => {
  it('separates Organization, user and register, including separators inside identifiers', () => {
    const invoice = viewStorageKey('o', 'u', 'sales-invoices');
    const keys = REGISTERS.flatMap(register => [
      viewStorageKey('o', 'u', register), viewStorageKey('o', 'v', register), viewStorageKey('p', 'u', register),
    ]);

    expect(new Set(keys).size).toBe(3 * REGISTERS.length);
    expect(viewStorageKey('o', 'v', 'sales-invoices')).not.toBe(invoice);
    expect(viewStorageKey('p', 'u', 'sales-invoices')).not.toBe(invoice);
    expect(viewStorageKey('o', 'u', 'sales-returns')).not.toBe(invoice);
    expect(viewStorageKey('o', 'u', 'supplier-bills')).not.toBe(invoice);
    expect(viewStorageKey('o:', 'u', 'dashboard')).not.toBe(viewStorageKey('o', ':u', 'dashboard'));
  });

  it('keeps valid named layouts and recovers from stale ids and unrecognized widget names', () => {
    const view = { id: 'v', name: 'Sales', hidden: ['stock'] };
    const views = [{ ...view, hidden: ['stock', 'stock', 'stale'] }, null, { ...view, id: 'other' }, { id: 'x', name: 'Blank', hidden: WIDGETS }];

    expect(readViews({ active: 'v', views })).toEqual({ active: 'v', views: [view] });
    expect(readViews({ active: 'x', views })).toEqual({ active: '', views: [view] });
    expect(readViews(null)).toEqual({ active: '', views: [] });
  });

  it('keeps Organization-wide widgets out of branch dashboards even on saved views', () => {
    const onlyReceivables = WIDGETS.filter(key => key !== 'receivable');

    expect(visibleWidgets(onlyReceivables, false)).toEqual(['receivable']);
    expect(visibleWidgets(onlyReceivables, true)).toEqual([]);
    expect(visibleWidgets(['stock'], true)).toEqual(['summary', 'bank', 'cashflow', 'profitLoss', 'pnlTrend', 'salesReturns']);
  });

  it('bounds column widths, trims labels and ignores malformed overrides', () => {
    const settings = readColumns({
      customer: { width: 245, label: '  Client ', hidden: true }, date: { hidden: 'yes', width: -1 },
      total: { width: 2000 }, status: [], extra: null,
    });

    expect(settings.customer).toEqual({ label: 'Client', width: 245, hidden: true });
    expect(settings.date?.hidden).toBe(false);
    expect(settings.date?.width).toBeUndefined();
    expect(settings.total?.width).toBeUndefined();
    expect(settings.status).toBeUndefined();
    expect(readColumns(42)).toEqual({});
  });
});
