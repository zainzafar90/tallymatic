import type { SmartModulesConfig } from '@tezaccount/db';
import type { ShopType } from '@tezaccount/shared';
import { DEFAULT_SMART_MODULES } from '../platform/smart-settings.service.js';

const PRESET_OVERRIDES: Record<ShopType, Partial<SmartModulesConfig>> = {
  retail: { pos: true },
  wholesale: { pos: false, quotations: true, orders: true, purchaseOrders: true },
  mobile_electronics: { pos: true, warranty: true },
  manufacturer: { manufacturing: true },
  other: {},
};

export function smartModulesForShopType(shopType: ShopType): SmartModulesConfig {
  return { ...DEFAULT_SMART_MODULES, ...PRESET_OVERRIDES[shopType] };
}
