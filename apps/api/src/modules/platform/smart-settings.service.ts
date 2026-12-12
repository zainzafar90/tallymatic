import { isDeepStrictEqual } from 'node:util';
import { eq } from 'drizzle-orm';
import {
  auditLogs,
  orgSmartSettings,
  withTenantTx,
  type SmartModulesConfig,
  type SmartPreferencesConfig,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import type { ReportPrintPreferences, UpdateSmartSettingsInput } from '@tezaccount/shared';
import { DomainError, ForbiddenError, StateConflictError } from '../../infra/errors.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import {
  DEFAULT_FAVOURITE_REPORTS,
  DEFAULT_SMART_MODULES,
  DEFAULT_SMART_PREFERENCES,
  LEGACY_FAVOURITE_REMAP,
  MAX_FAVOURITES,
  VALID_REPORT_ENGINE_IDS,
} from './smart-settings-defaults.js';

export { DEFAULT_FAVOURITE_REPORTS, DEFAULT_SMART_MODULES, DEFAULT_SMART_PREFERENCES };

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

export function normalizeSmartPreferences(raw?: Partial<SmartPreferencesConfig>): SmartPreferencesConfig & ReportPrintPreferences {
  const merged = { ...DEFAULT_SMART_PREFERENCES, ...(raw ?? {}) };
  const normalizedTpl = String(merged.defaultInvoiceTemplate) === 'a4_english' ? 'a4_en' : merged.defaultInvoiceTemplate;
  const normalizedDateFmt = merged.dateFormat === 'dd/mm/yyyy' ? 'dd-mm-yyyy' : merged.dateFormat;

  return { ...merged, defaultInvoiceTemplate: normalizedTpl, dateFormat: normalizedDateFmt };
}

async function lockOrSeedSmartSettingsTx(tx: TezAccountTx, organizationId: string) {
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

export async function getOrgSmartSettings(db: TezAccountDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(orgSmartSettings)
      .where(eq(orgSmartSettings.organizationId, organizationId))
      .limit(1);

    return {
      modules: { ...DEFAULT_SMART_MODULES, ...(row?.modulesJson ?? {}) },
      preferences: normalizeSmartPreferences(row?.preferencesJson),
      favouriteReports: normalizeFavouriteReportKeys(row ? row.favouriteReportsJson : DEFAULT_FAVOURITE_REPORTS),
    };
  });
}

export async function updateOrgSmartSettings(
  db: TezAccountDb,
  params: UpdateSmartSettingsInput & { organizationId: string; actorId?: string; actorRole?: ActorRole; isOrgAdmin?: boolean }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const existing = await lockOrSeedSmartSettingsTx(tx, params.organizationId);
    const currentZeroPolicy = existing?.preferencesJson?.zeroCreditLimitPolicy ?? 'unlimited';
    const requestedZeroPolicy = params.preferences?.zeroCreditLimitPolicy;
    const currentPosCredit = existing?.preferencesJson?.allowPosCreditSales ?? true;
    const requestedPosCredit = params.preferences?.allowPosCreditSales;
    const changingAdminPolicy =
      (requestedZeroPolicy !== undefined && requestedZeroPolicy !== currentZeroPolicy) ||
      (requestedPosCredit !== undefined && requestedPosCredit !== currentPosCredit);

    if (changingAdminPolicy && params.actorRole !== 'owner' && !params.isOrgAdmin) {
      throw new ForbiddenError('Only an organization owner or admin can change credit sales policies');
    }

    for (const key of ['printTemplates', 'barcodeTemplates'] as const) {
      const expected = params.expectedTemplates?.[key];

      if (expected !== undefined && !isDeepStrictEqual(existing?.preferencesJson?.[key] ?? [], expected)) {
        throw new StateConflictError('Templates changed. Review the latest templates before saving.', 'STALE_TEMPLATES');
      }
    }

    const nextModules: SmartModulesConfig = {
      ...DEFAULT_SMART_MODULES,
      ...(existing?.modulesJson ?? {}),
      ...(params.modules ?? {}),
    };
    const nextPrefs = normalizeSmartPreferences({ ...(existing?.preferencesJson ?? {}), ...(params.preferences ?? {}) });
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
  db: TezAccountDb,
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
