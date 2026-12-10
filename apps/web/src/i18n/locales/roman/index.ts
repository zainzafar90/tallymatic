import type { AppResources } from '../en';
import common from './common.json';
import nav from './nav.json';
import ui from './ui.json';
import auth from './auth.json';
import dashboard from './dashboard.json';
import sales from './sales.json';
import ledger from './ledger.json';
import purchases from './purchases.json';
import settings from './settings.json';
import platform from './platform.json';
import accounting from './accounting.json';
import tax from './tax.json';
import fx from './fx.json';
import banking from './banking.json';
import masters from './masters.json';
import inventory from './inventory.json';
import warranty from './warranty.json';
import manufacturing from './manufacturing.json';
import pos from './pos.json';
import workforce from './workforce.json';
import { REPORT_CATALOGS } from '@tezaccount/shared';
import governance from './governance.json';
import fixedAssets from './fixed-assets.json';
import projects from './projects.json';

export const romanResources = {
  common,
  nav,
  ui,
  auth,
  dashboard,
  sales,
  ledger,
  purchases,
  settings,
  platform,
  accounting,
  tax,
  fx,
  banking,
  masters,
  inventory,
  warranty,
  manufacturing,
  pos,
  workforce,
  reports: REPORT_CATALOGS.roman,
  governance,
  'fixed-assets': fixedAssets,
  projects,
} satisfies AppResources;
