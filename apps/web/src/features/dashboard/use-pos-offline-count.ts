import { useSessionQuery } from '../auth/auth.queries';
import { createPosOfflineQueue } from '../pos/pos-offline-queue';

export function usePosOfflineCount(): number {
  const session = useSessionQuery().data;
  const orgId = session?.organization?.id;
  const userId = session?.user.id;

  if (!orgId || !userId) {
    return 0;
  }

  try {
    return createPosOfflineQueue(orgId, userId).list().length;
  } catch {
    return 0;
  }
}
