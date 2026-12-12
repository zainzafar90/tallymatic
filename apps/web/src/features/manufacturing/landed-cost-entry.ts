import { decimalMoneySchema, toMinor } from '@tezaccount/shared';

export function newLayer() {
  return { key: crypto.randomUUID(), layerId: '', amount: '' };
}

export function checkLayerCharges(total: string, charges: string[], digits: number) {
  if (!decimalMoneySchema.safeParse(total).success || charges.some(value => !decimalMoneySchema.safeParse(value).success)) {
    return null;
  }

  const expected = toMinor(total, digits);
  const assigned = charges.reduce((sum, value) => sum + toMinor(value, digits), 0n);

  return { expected, assigned, balanced: expected > 0n && expected === assigned };
}
