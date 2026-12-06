import { eq } from 'drizzle-orm';
import {
  auditLogs,
  orgSmartSettings,
  withTenantTx,
  type SmartModulesConfig,
  type SmartPreferencesConfig,
  type TallymaticDb,
  type TallymaticTx,
} from '@tallymatic/db';
import type { UpdateSmartSettingsInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';

const MAX_FAVOURITES = 80;

export const DEFAULT_SMART_MODULES: SmartModulesConfig = {
  divisions: true,
  warranty: true,
  priceLists: true,
  workforce: true,
  pos: false,
  projects: false,
  manufacturing: false,
  fixedAssets: false,
  fx: false,
};

export const DEFAULT_SMART_PREFERENCES: SmartPreferencesConfig = {
  defaultInvoiceTemplate: 'mini',
  warnOnOversale: true,
  roundOffSales: false,
  dateFormat: 'dd/mm/yyyy',
};

export const DEFAULT_FAVOURITE_REPORTS: string[] = [
  'sales_register:Sale Invoices/Credits (By Date)',
  'party_statement:Customer Statement',
  'party_statement:Customer Statement (Invoice Detail)',
  'receivables_aging:Sales Recovery (By Date)',
  'receivables_aging:Customers Balances Summary',
  'party_statement:Combined Account Statement (Invoice Detail)',
  'inventory_valuation:Stock Valuation',
  'serial_batch_warranty:Product Stock (By Location / Batch)',
  'inventory_valuation:Out of Stock',
  'inventory_valuation:Low Stock',
  'inventory_valuation:Price List',
  'financial_statements:Trial Balance',
  'financial_statements:Profit & Loss',
  'business_unit_settlement:Division Cashbox & Tranche Settlement',
  'serial_batch_warranty:Shelf-Warranty Expiry & RMA',
  'governance_audit:Log List Report',
];

function normalizePrefs(raw?: Partial<SmartPreferencesConfig>): SmartPreferencesConfig {
  const merged = { ...DEFAULT_SMART_PREFERENCES, ...(raw ?? {}) };
  const tpl = String(merged.defaultInvoiceTemplate);
  const normalizedTpl = tpl === 'a4_english' ? 'a4_en' : merged.defaultInvoiceTemplate;

  return { ...merged, defaultInvoiceTemplate: normalizedTpl };
}

async function lockOrSeedSmartSettingsTx(tx: TallymaticTx, organizationId: string) {
  await tx
    .insert(orgSmartSettings)
    .values({
      organizationId,
      modulesJson: DEFAULT_SMART_MODULES,
      preferencesJson: DEFAULT_SMART_PREFERENCES,
      favouriteReportsJson: DEFAULT_FAVOURITE_REPORTS,
      updatedAt: new Date(),
    })
    .onConflictDoNothing({ target: orgSmartSettings.organizationId });

  const [locked] = await tx
    .select()
    .from(orgSmartSettings)
    .where(eq(orgSmartSettings.organizationId, organizationId))
    .for('update');

  return locked;
}

export async function getOrgSmartSettings(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(orgSmartSettings)
      .where(eq(orgSmartSettings.organizationId, organizationId))
      .limit(1);

    return {
      modules: { ...DEFAULT_SMART_MODULES, ...(row?.modulesJson ?? {}) },
      preferences: normalizePrefs(row?.preferencesJson),
      favouriteReports: row ? row.favouriteReportsJson : DEFAULT_FAVOURITE_REPORTS,
    };
  });
}

export async function updateOrgSmartSettings(
  db: TallymaticDb,
  params: UpdateSmartSettingsInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const existing = await lockOrSeedSmartSettingsTx(tx, params.organizationId);
    const nextModules: SmartModulesConfig = {
      ...DEFAULT_SMART_MODULES,
      ...(existing?.modulesJson ?? {}),
      ...(params.modules ?? {}),
    };
    const nextPrefs = normalizePrefs({ ...(existing?.preferencesJson ?? {}), ...(params.preferences ?? {}) });
    const updateSet: {
      modulesJson: SmartModulesConfig;
      preferencesJson: SmartPreferencesConfig;
      favouriteReportsJson?: string[];
      updatedAt: Date;
    } = {
      modulesJson: nextModules,
      preferencesJson: nextPrefs,
      updatedAt: new Date(),
    };

    if (params.favouriteReports !== undefined) {
      updateSet.favouriteReportsJson = params.favouriteReports;
    }

    await tx
      .update(orgSmartSettings)
      .set(updateSet)
      .where(eq(orgSmartSettings.organizationId, params.organizationId));

    const nextFavs = params.favouriteReports ?? existing?.favouriteReportsJson ?? DEFAULT_FAVOURITE_REPORTS;

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'org_smart_settings',
      diffJson: { modules: nextModules, preferences: nextPrefs, favCount: nextFavs.length },
    });

    return { modules: nextModules, preferences: nextPrefs, favouriteReports: nextFavs };
  });
}

export async function toggleFavouriteReport(
  db: TallymaticDb,
  params: { organizationId: string; reportKey: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const existing = await lockOrSeedSmartSettingsTx(tx, params.organizationId);
    const current = existing ? existing.favouriteReportsJson : DEFAULT_FAVOURITE_REPORTS;
    const set = new Set(current);

    if (set.has(params.reportKey)) {
      set.delete(params.reportKey);
    } else {
      if (set.size >= MAX_FAVOURITES) {
        throw new DomainError(`Maximum of ${MAX_FAVOURITES} favourite reports reached`, 400, 'FAVOURITES_LIMIT_EXCEEDED');
      }

      set.add(params.reportKey);
    }

    const nextFavs = [...set];

    await tx
      .update(orgSmartSettings)
      .set({ favouriteReportsJson: nextFavs, updatedAt: new Date() })
      .where(eq(orgSmartSettings.organizationId, params.organizationId));

    return { favouriteReports: nextFavs, starred: set.has(params.reportKey) };
  });
}
