import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { resetSessionScopedCache } from '../auth/auth.queries';
import { fetchUserOrganizations, switchActiveOrganization } from './organizations.api';

export function useUserOrganizationsQuery(enabled = true) {
  return useQuery({
    queryKey: ['session-organizations'] as const,
    queryFn: fetchUserOrganizations,
    enabled,
    staleTime: 60_000,
  });
}

export function useSwitchOrganizationMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (organizationId: string) => switchActiveOrganization(organizationId),
    onSuccess: () => {
      resetSessionScopedCache(qc);
    },
  });
}
