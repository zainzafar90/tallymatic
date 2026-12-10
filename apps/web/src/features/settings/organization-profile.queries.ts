import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UpdateOrganizationProfileInput } from '@tezaccount/shared';
import { queryKeys } from '../../app/query-keys';
import { fetchOrganizationProfile, patchOrganizationProfile } from './organization-profile.api';

export function useOrganizationProfile(enabled = true) {
  return useQuery({
    queryKey: queryKeys.orgProfile,
    queryFn: fetchOrganizationProfile,
    enabled,
  });
}

export function useUpdateOrganizationProfileMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: UpdateOrganizationProfileInput) => patchOrganizationProfile(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.orgProfile });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
      void queryClient.invalidateQueries({ queryKey: queryKeys.khata });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboardRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.taxOverview });
    },
  });
}
