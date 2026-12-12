import { describe, expect, it } from 'vitest';
import { analyticalPreset, runReportSchema } from '@tezaccount/shared';
import { analyticalCrosstab } from '../modules/reports/analytical-crosstab.js';

describe('Monthly analytical measures', () => {
  it('weights rates by quantity, separates years, and leaves incomplete or zero denominators blank', () => {
    const input = runReportSchema.parse({
      engineId: 'analytical_crosstab', presetName: 'bills_products_pivot', measureOne: 'rate', measureTwo: 'quantity',
      fromDate: '2025-12-01', toDate: '2026-02-28',
    });
    const preset = analyticalPreset(input.presetName);

    if (!preset) {
      throw new Error('Missing purchase product preset');
    }

    const product = { groupKey: 'sku', groupLabel: 'Display' };
    const report = analyticalCrosstab({ ...input, organizationId: 'test' }, preset, [
      { ...product, date: '2025-12-01', values: { amount: 100n, quantity: 10000n } },
      { ...product, date: '2025-12-05', values: { amount: 600n, quantity: 30000n } },
      { ...product, date: '2026-01-02', values: { amount: 105n, quantity: 0n } },
      { ...product, date: '2026-02-02', values: { amount: 100n, quantity: null } },
    ]);

    expect(report.rows).toMatchObject([
      { year: 2025, annual: 1.75, dec: 1.75 }, { year: 2025, annual: 4, dec: 4 },
      { year: 2026, annual: null, jan: null, feb: null }, { year: 2026, annual: null, jan: 0, feb: null },
    ]);
  });
});
