import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FALLBACK_SMART_SETTINGS,
  fetchSmartSettings,
  toggleFavouriteReportApi,
  updateSmartSettings,
  type SmartModulesDto,
  type SmartPreferencesDto,
  type SmartSettingsResponse,
} from './smart-settings.api';

export const SMART_SETTINGS_KEY = ['smart-settings'] as const;
const CACHE_PREFIX = 'tez_smart_settings_v1:';

function readCachedSmartSettings(orgId?: string | null): SmartSettingsResponse | undefined {
  if (!orgId || typeof window === 'undefined') {
    return undefined;
  }

  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${orgId}`);

    if (!raw) {
      return undefined;
    }

    const parsed = JSON.parse(raw) as Partial<SmartSettingsResponse>;
    const rawDateFmt = parsed.preferences?.dateFormat;
    const normalizedDateFmt = !rawDateFmt || rawDateFmt === 'dd/mm/yyyy' ? 'dd-mm-yyyy' : rawDateFmt;

    return {
      modules: { ...FALLBACK_SMART_SETTINGS.modules, ...(parsed.modules ?? {}) },
      preferences: { ...FALLBACK_SMART_SETTINGS.preferences, ...(parsed.preferences ?? {}), dateFormat: normalizedDateFmt },
      favouriteReports: Array.isArray(parsed.favouriteReports) ? parsed.favouriteReports : [],
    };
  } catch {
    return undefined;
  }
}

function writeCachedSmartSettings(orgId: string | null | undefined, settings: SmartSettingsResponse): void {
  if (!orgId || typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${orgId}`, JSON.stringify(settings));
  } catch {
    /* Ignore storage quota errors */
  }
}

type SmartPatch = {
  modules?: Partial<SmartModulesDto>;
  preferences?: Partial<SmartPreferencesDto>;
  favouriteReports?: string[];
};

let serializedSaveTail: Promise<unknown> = Promise.resolve();
let inFlightSaves = 0;
let activeSmartOrgId: string | null = null;

function enqueueSmartSave(payload: SmartPatch) {
  inFlightSaves += 1;
  const next = serializedSaveTail
    .catch(() => undefined)
    .then(() => updateSmartSettings(payload));

  serializedSaveTail = next;

  return next.finally(() => {
    inFlightSaves = Math.max(0, inFlightSaves - 1);
  });
}

function mergeSmartPatch(
  prev: SmartSettingsResponse | undefined,
  patch: SmartPatch
): SmartSettingsResponse {
  const base = prev ?? FALLBACK_SMART_SETTINGS;

  return {
    modules: { ...base.modules, ...(patch.modules ?? {}) },
    preferences: { ...base.preferences, ...(patch.preferences ?? {}) },
    favouriteReports: patch.favouriteReports ?? base.favouriteReports,
  };
}

export function useSmartSettings(enabled = true, orgId?: string | null) {
  if (orgId) {
    activeSmartOrgId = orgId;
  }

  return useQuery({
    queryKey: SMART_SETTINGS_KEY,
    queryFn: async () => {
      const settings = await fetchSmartSettings();

      writeCachedSmartSettings(orgId, settings);

      return settings;
    },
    enabled,
    staleTime: 30_000,
    placeholderData: () => readCachedSmartSettings(orgId),
  });
}

export function useUpdateSmartSettingsMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: SmartPatch) => enqueueSmartSave(payload),
    onMutate: (payload) => {
      void qc.cancelQueries({ queryKey: SMART_SETTINGS_KEY });
      const previous = qc.getQueryData<SmartSettingsResponse>(SMART_SETTINGS_KEY);

      qc.setQueryData<SmartSettingsResponse>(SMART_SETTINGS_KEY, (curr) => mergeSmartPatch(curr, payload));

      return { previous };
    },
    onSuccess: (res) => {
      if (inFlightSaves === 0) {
        qc.setQueryData(SMART_SETTINGS_KEY, res.settings);
        writeCachedSmartSettings(activeSmartOrgId, res.settings);
      }
    },
    onError: (_err, _payload, ctx) => {
      if (ctx?.previous) {
        qc.setQueryData(SMART_SETTINGS_KEY, ctx.previous);
      }

      void qc.invalidateQueries({ queryKey: SMART_SETTINGS_KEY });
    },
  });
}

export function useToggleFavouriteReportMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (reportKey: string) => toggleFavouriteReportApi(reportKey),
    onSuccess: (res) => {
      qc.setQueryData(SMART_SETTINGS_KEY, (prev: SmartSettingsResponse | undefined) => ({
        ...(prev ?? FALLBACK_SMART_SETTINGS),
        favouriteReports: res.favouriteReports,
      }));
    },
  });
}
