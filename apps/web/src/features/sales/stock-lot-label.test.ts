import { expect, it } from 'vitest';
import { stockLotLabel } from './stock-lot-label';

it('shows the exact serial once alongside the Stock Lot identifier', () => {
  expect(stockLotLabel({ lotCode: 'Rack 1' })).toBe('Rack 1');
  expect(stockLotLabel({ lotCode: 'Rack 1', serialNumber: 'AC-122' })).toBe('Rack 1 · AC-122');
  expect(stockLotLabel({ lotCode: 'AC-122', serialNumber: ' ac-122 ' })).toBe('AC-122');
  expect(stockLotLabel({ lotCode: '', serialNumber: 'AC-122' })).toBe('AC-122');
});
