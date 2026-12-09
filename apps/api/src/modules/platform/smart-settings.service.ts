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
import { REPORT_ENGINES, type UpdateSmartSettingsInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';

const MAX_FAVOURITES = 80;
const VALID_REPORT_ENGINE_IDS = new Set(REPORT_ENGINES.map((e) => e.id));

const LEGACY_FAVOURITE_REMAP: Record<string, string> = {
  'party_statement:Customer Statement': 'party_statements:Customer Balances Statement',
  'party_statement:Customer Statement (Invoice Detail)': 'party_statements:Customer Balances Statement',
  'party_statement:Supplier Statement': 'party_statements:Supplier Balances Statement',
  'party_statement:Combined Account Statement (Invoice Detail)': 'party_statements:Combined Account Balances Summary',
  'serial_batch_warranty:Product Stock (By Location / Batch)': 'inventory_valuation:Product Stock (By Location / Batch)',
  'serial_batch_warranty:Shelf-Warranty Expiry & RMA': 'warranty_claims_rma:Expiring Supplier Shelf-Warranty Stock',
  'inventory_valuation:Stock Valuation': 'inventory_valuation:Stock Valuation (By Location)',
  'financial_statements:Profit & Loss': 'financial_statements:Profit & Loss Account',
  'receivables_aging:Customers Balances Summary': 'party_statements:Customer Balances Statement',
  'business_unit_settlement:Division Open Receivables & Aging': 'business_unit_settlement:Division Cashbox & Tranche Settlement',
};

function normalizeFavouriteReportKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of keys) {
    const mapped = LEGACY_FAVOURITE_REMAP[raw] ?? raw;
    const colon = mapped.indexOf(':');
    const engineId = colon > 0 ? mapped.slice(0, colon) : mapped;

    if (!VALID_REPORT_ENGINE_IDS.has(engineId) || seen.has(mapped)) {
      continue;
    }

    seen.add(mapped);
    out.push(mapped);
  }

  return out;
}

export const DEFAULT_SMART_MODULES: SmartModulesConfig = {
  divisions: true,
  warranty: true,
  priceLists: true,
  chequePrinting: true,
  workforce: true,
  pos: false,
  projects: false,
  manufacturing: false,
  fixedAssets: false,
  fx: false,
  quotations: true,
  orders: true,
  purchaseOrders: true,
  pdc: true,
};

export const DEFAULT_SMART_PREFERENCES: SmartPreferencesConfig = {
  defaultInvoiceTemplate: 'mini',
  warnOnOversale: true,
  roundOffSales: false,
  dateFormat: 'dd/mm/yyyy',
};

export const DEFAULT_FAVOURITE_REPORTS: string[] = [
  'sales_register:Sale Invoices/Credits (By Date)',
  'party_statements:Customer Balances Statement',
  'party_statements:Supplier Balances Statement',
  'receivables_aging:Aged Debtors Summary',
  'party_statements:Combined Account Balances Summary',
  'inventory_valuation:Stock Valuation (By Location)',
  'inventory_valuation:Product Stock (By Location / Batch)',
  'inventory_valuation:Out of Stock',
  'inventory_valuation:Low Stock',
  'inventory_valuation:Price List',
  'financial_statements:Trial Balance',
  'financial_statements:Profit & Loss Account',
  'business_unit_settlement:Division Cashbox & Tranche Settlement',
  'warranty_claims_rma:Expiring Supplier Shelf-Warranty Stock',
  'governance_audit:Log List Report',
];

function normalizePrefs(raw?: Partial<SmartPreferencesConfig>): SmartPreferencesConfig {
  const merged = { ...DEFAULT_SMART_PREFERENCES, ...(raw ?? {}) };
  const normalizedTpl = String(merged.defaultInvoiceTemplate) === 'a4_english' ? 'a4_en' : merged.defaultInvoiceTemplate;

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
      favouriteReports: normalizeFavouriteReportKeys(row ? row.favouriteReportsJson : DEFAULT_FAVOURITE_REPORTS),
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
      updateSet.favouriteReportsJson = normalizeFavouriteReportKeys(params.favouriteReports);
    }

    await tx
      .update(orgSmartSettings)
      .set(updateSet)
      .where(eq(orgSmartSettings.organizationId, params.organizationId));

    const nextFavs = normalizeFavouriteReportKeys(
      params.favouriteReports ?? existing?.favouriteReportsJson ?? DEFAULT_FAVOURITE_REPORTS
    );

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
    const current = normalizeFavouriteReportKeys(existing ? existing.favouriteReportsJson : DEFAULT_FAVOURITE_REPORTS);
    const normalizedKey = LEGACY_FAVOURITE_REMAP[params.reportKey] ?? params.reportKey;
    const colon = normalizedKey.indexOf(':');
    const engineId = colon > 0 ? normalizedKey.slice(0, colon) : normalizedKey;

    if (!VALID_REPORT_ENGINE_IDS.has(engineId)) {
      throw new DomainError(`Unknown report engine in favourite key: ${params.reportKey}`, 400, 'INVALID_REPORT_KEY');
    }

    const set = new Set(current);

    if (set.has(normalizedKey)) {
      set.delete(normalizedKey);
    } else {
      if (set.size >= MAX_FAVOURITES) {
        throw new DomainError(`Maximum of ${MAX_FAVOURITES} favourite reports reached`, 400, 'FAVOURITES_LIMIT_EXCEEDED');
      }

      set.add(normalizedKey);
    }

    const nextFavs = [...set];

    await tx
      .update(orgSmartSettings)
      .set({ favouriteReportsJson: nextFavs, updatedAt: new Date() })
      .where(eq(orgSmartSettings.organizationId, params.organizationId));

    return { favouriteReports: nextFavs, starred: set.has(normalizedKey) };
  });
}
