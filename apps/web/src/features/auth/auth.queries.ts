import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchSession,
  onboardOrganization,
  signInWithEmail,
  signOutSession,
  signUpWithEmail,
} from './auth.api';

export function resetSessionScopedCache(queryClient: QueryClient, clearSession = false) {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.session[0] });

  if (clearSession) {
    queryClient.setQueryData(queryKeys.session, null);
  }

  void queryClient.invalidateQueries({ queryKey: queryKeys.session, refetchType: 'active' });
}

export function useSessionQuery() {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: fetchSession,
    retry: false,
  });
}

export function useSignInMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: signInWithEmail,
    onSuccess: () => {
      resetSessionScopedCache(queryClient);
    },
  });
}

export function useSignUpMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: signUpWithEmail,
    onSuccess: () => {
      resetSessionScopedCache(queryClient);
    },
  });
}

export function useOnboardOrgMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: onboardOrganization,
    onSuccess: () => {
      resetSessionScopedCache(queryClient);
    },
  });
}

export function useSignOutMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: signOutSession,
    onSuccess: () => {
      resetSessionScopedCache(queryClient, true);
    },
  });
}
