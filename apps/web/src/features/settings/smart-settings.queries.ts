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

type SmartPatch = {
  modules?: Partial<SmartModulesDto>;
  preferences?: Partial<SmartPreferencesDto>;
  favouriteReports?: string[];
};

let serializedSaveTail: Promise<unknown> = Promise.resolve();
let inFlightSaves = 0;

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

export function useSmartSettings(enabled = true) {
  return useQuery({
    queryKey: SMART_SETTINGS_KEY,
    queryFn: fetchSmartSettings,
    enabled,
    staleTime: 30_000,
  });
}

export function useUpdateSmartSettingsMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: SmartPatch) => enqueueSmartSave(payload),
    onMutate: async (payload) => {
      await qc.cancelQueries({ queryKey: SMART_SETTINGS_KEY });
      const previous = qc.getQueryData<SmartSettingsResponse>(SMART_SETTINGS_KEY);

      qc.setQueryData<SmartSettingsResponse>(SMART_SETTINGS_KEY, (curr) => mergeSmartPatch(curr, payload));

      return { previous };
    },
    onSuccess: (res) => {
      if (inFlightSaves === 0) {
        qc.setQueryData(SMART_SETTINGS_KEY, res.settings);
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
