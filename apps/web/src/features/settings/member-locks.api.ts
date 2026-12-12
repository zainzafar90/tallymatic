import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MemberLockRecord, SetMemberLocks } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import type { GovernanceMemberDto } from '../governance/governance.api';

const path = '/api/governance/members/lock-dates';

export function lockSnapshot(member: GovernanceMemberDto): SetMemberLocks['members'][number] {
  const { policyId, lockMode, fixedLockDate, rollingUnlockDays } = member;

  return { policyId, lockMode, fixedLockDate, rollingUnlockDays };
}

export function useSetMemberLocks() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (input: SetMemberLocks) => requestJson<{ changed: number }>(path, {
      method: 'PATCH', body: JSON.stringify(input),
    }),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.governanceOverview }),
  });
}

export function useLockHistory(policyId: string, page: number) {
  const params = new URLSearchParams({ offset: String(page * 20) });

  if (policyId) {
    params.set('policyId', policyId);
  }

  return useQuery({
    queryKey: [...queryKeys.governanceOverview, 'lock-dates', policyId, page],
    queryFn: ({ signal }) => requestJson<{ rows: MemberLockRecord[]; total: number }>(`${path}?${params}`, { signal }),
    retry: false,
  });
}
