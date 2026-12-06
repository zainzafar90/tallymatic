import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FALLBACK_SMART_SETTINGS,
  fetchSmartSettings,
  toggleFavouriteReportApi,
  updateSmartSettings,
  type SmartModulesDto,
  type SmartPreferencesDto,
} from './smart-settings.api';

export const SMART_SETTINGS_KEY = ['smart-settings'] as const;

export function useSmartSettings(enabled = true) {
  return useQuery({
    queryKey: SMART_SETTINGS_KEY,
    queryFn: fetchSmartSettings,
    enabled,
    placeholderData: FALLBACK_SMART_SETTINGS,
  });
}

export function useUpdateSmartSettingsMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      modules?: Partial<SmartModulesDto>;
      preferences?: Partial<SmartPreferencesDto>;
      favouriteReports?: string[];
    }) => updateSmartSettings(payload),
    onSuccess: (res) => {
      qc.setQueryData(SMART_SETTINGS_KEY, res.settings);
    },
  });
}

export function useToggleFavouriteReportMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (reportKey: string) => toggleFavouriteReportApi(reportKey),
    onSuccess: (res) => {
      qc.setQueryData(SMART_SETTINGS_KEY, (prev: typeof FALLBACK_SMART_SETTINGS | undefined) => ({
        ...(prev ?? FALLBACK_SMART_SETTINGS),
        favouriteReports: res.favouriteReports,
      }));
    },
  });
}
