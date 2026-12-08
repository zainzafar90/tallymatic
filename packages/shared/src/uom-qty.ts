const FRACTIONAL_UOM_CODES = new Set([
  'KG',
  'G',
  'GM',
  'GRAM',
  'L',
  'LTR',
  'ML',
  'M',
  'MTR',
  'CM',
  'FT',
  'SQFT',
  'YD',
  'TON',
  'LB',
  'OZ',
]);

export function isFractionalUom(code?: string | null): boolean {
  if (!code) {
    return false;
  }

  return FRACTIONAL_UOM_CODES.has(code.trim().toUpperCase());
}

export function qtyInputAttrs(allowDecimal: boolean): {
  step: '1' | '0.01';
  min: '1' | '0.01';
  inputMode: 'numeric' | 'decimal';
} {
  return {
    step: allowDecimal ? '0.01' : '1',
    min: allowDecimal ? '0.01' : '1',
    inputMode: allowDecimal ? 'decimal' : 'numeric',
  };
}
