import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { ApiHttpError } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { beginWorkflow, reportQueue } from '../../app/workflow-events';
import { postPosCheckout, type PosReceiptDto } from './pos.api';
import { adoptLegacyPosOrder, discardLegacyPosOrder, listLegacyPosOrders } from './pos-offline-legacy';
import { createPosOfflineQueue, type QueuedPosOrder } from './pos-offline-queue';
import { repriceQueuedOrder } from './pos-queue-review';

interface PosSyncResult {
  synced: number;
  failed: number;
  lastReceipt: PosReceiptDto | null;
}

export function usePosOfflineSync(orgId: string, userId: string, onReceipt: (receipt: PosReceiptDto) => void) {
  const { t } = useTranslation('pos');
  const qc = useQueryClient();
  const queue = useMemo(() => createPosOfflineQueue(orgId, userId), [orgId, userId]);
  const [items, setItems] = useState<QueuedPosOrder[]>(() => queue.list());
  const [legacyItems, setLegacyItems] = useState<QueuedPosOrder[]>(() => listLegacyPosOrders());
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const running = useRef(false);
  const notifyRef = useRef<(result: PosSyncResult) => void>(() => undefined);

  notifyRef.current = (result) => {
    if (result.lastReceipt) {
      onReceipt(result.lastReceipt);
    }

    if (result.synced > 0) {
      invalidateLedgerQueries(qc);
      toast.success(t('page.toast.synced', { count: result.synced }));
    }

    if (result.failed > 0) {
      toast.error(t('page.toast.syncFailed', { count: result.failed }));
    }
  };

  const refresh = useCallback(() => {
    setItems(queue.list());
    setLegacyItems(listLegacyPosOrders());
  }, [queue]);

  const enqueue = useCallback(
    (order: QueuedPosOrder) => {
      queue.enqueue(order);
      refresh();
    },
    [queue, refresh]
  );

  useEffect(() => {
    if (!isOnline || items.length === 0) {
      return;
    }

    const sample = () => reportQueue(items.length, items[0]?.queuedAt);

    sample();
    const timer = window.setInterval(sample, 60_000);

    return () => window.clearInterval(timer);
  }, [items, isOnline]);

  const sync = useCallback(async (reviewedId?: string) => {
    if (running.current) {
      return;
    }

    running.current = true;
    setIsSyncing(true);

    const result: PosSyncResult = { synced: 0, failed: 0, lastReceipt: null };
    const pending = queue.list();

    reportQueue(pending.length, pending[0]?.queuedAt);

    for (const item of pending) {
      if (item.reviewPrices) {
        continue;
      }

      const retry = item.failedMessage !== undefined || item.clientOfflineId === reviewedId;
      const finish = beginWorkflow({ workflow: 'pos_sync', retry });

      try {
        const res = await postPosCheckout(item.payload, item.branchId ?? null, item.summaryTotal);

        queue.remove(item.clientOfflineId);
        finish('success');
        result.synced += 1;
        result.lastReceipt = res.receipt;
      } catch (error) {
        finish('failure');
        queue.markFailed(item.clientOfflineId, apiErrorMessage(error), error instanceof ApiHttpError && error.status === 412);
        result.failed += 1;
      }
    }

    running.current = false;
    setIsSyncing(false);
    refresh();
    notifyRef.current(result);
  }, [queue, refresh]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void sync();
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('storage', refresh);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('storage', refresh);
    };
  }, [sync, refresh]);

  async function review(id: string) {
    const item = queue.list().find(order => order.clientOfflineId === id && order.reviewPrices);

    if (!item || running.current) {
      return;
    }

    try {
      const { revised, changes } = await repriceQueuedOrder(item);
      const approved = window.confirm(t('attention.confirmPrices', { before: item.summaryTotal, after: revised.summaryTotal, changes }));
      const pending = queue.list().some(order => order.clientOfflineId === id && order.reviewPrices);

      if (approved && pending) {
        enqueue(revised);
        await sync(id);
      }
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  const remove = useCallback(
    (id: string) => {
      queue.remove(id);
      refresh();
    },
    [queue, refresh]
  );

  const adoptLegacy = useCallback(
    (id: string) => {
      adoptLegacyPosOrder(queue, id);
      refresh();
    },
    [queue, refresh]
  );

  const discardLegacy = useCallback(
    (id: string) => {
      discardLegacyPosOrder(id);
      refresh();
    },
    [refresh]
  );

  return { items, legacyItems, isSyncing, isOnline, enqueue, sync, review, remove, adoptLegacy, discardLegacy };
}
