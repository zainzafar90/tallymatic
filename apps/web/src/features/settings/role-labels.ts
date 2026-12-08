import type { ParseKeys } from 'i18next';

import enSettings from '../../i18n/locales/en/settings.json';

type SettingsKey = ParseKeys<'settings'>;
type ResourceId = keyof typeof enSettings.roles.resources;

export function resourceLabelKey(resourceKey: string): SettingsKey | null {
  return resourceKey in enSettings.roles.resources ? `roles.resources.${resourceKey as ResourceId}` : null;
}

export const GROUP_KEYS: Record<string, SettingsKey> = {
  sales: 'roles.groups.sales',
  purchases: 'roles.groups.purchases',
  bank: 'roles.groups.bank',
  inventory: 'roles.groups.inventory',
  business_units: 'roles.groups.businessUnits',
  claims_rma: 'roles.groups.claimsRma',
  settings: 'roles.groups.settings',
  workforce: 'roles.groups.workforce',
  tasks: 'roles.groups.tasks',
  projects: 'roles.groups.projects',
  budget: 'roles.groups.budget',
  fixed_assets: 'roles.groups.fixedAssets',
  assembly: 'roles.groups.assembly',
  landed_cost: 'roles.groups.landedCost',
  letter_of_credit: 'roles.groups.letterOfCredit',
  shopify: 'roles.groups.shopify',
  sms: 'roles.groups.sms',
  vehicles: 'roles.groups.vehicles',
};

export const ACTION_KEYS: Record<string, SettingsKey> = {
  view: 'roles.actions.view',
  add: 'roles.actions.add',
  modify: 'roles.actions.modify',
  delete: 'roles.actions.delete',
  print: 'roles.actions.print',
  export: 'roles.actions.export',
  import: 'roles.actions.import',
  approve: 'roles.actions.approve',
  finish: 'roles.actions.finish',
  void: 'roles.actions.void',
};
