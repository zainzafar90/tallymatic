import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchSession,
  onboardOrganization,
  signInWithEmail,
  signOutSession,
  signUpWithEmail,
} from './auth.api';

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
      queryClient.clear();
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

export function useSignUpMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: signUpWithEmail,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

export function useOnboardOrgMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: onboardOrganization,
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });
}

export function useSignOutMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: signOutSession,
    onSuccess: () => {
      queryClient.clear();
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}
