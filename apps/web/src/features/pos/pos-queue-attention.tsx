import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import type { QueuedPosOrder } from './pos-offline-queue';

export interface PosQueueAttentionProps {
  items: QueuedPosOrder[];
  onDiscard: (clientOfflineId: string) => void;
}

export function PosQueueAttention({ items, onDiscard }: PosQueueAttentionProps) {
  const { t } = useTranslation('pos');
  const failed = items.filter((item) => item.failedMessage);

  if (failed.length === 0) {
    return null;
  }

  return (
    <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
      <p className="font-semibold">{t('attention.heading', { count: failed.length })}</p>
      <ul className="space-y-2">
        {failed.map((item) => (
          <li key={item.clientOfflineId} className="flex items-center justify-between gap-3">
            <span>
              {item.payload.lines.length} · {item.failedMessage}
            </span>
            <Button size="sm" variant="outline" onClick={() => onDiscard(item.clientOfflineId)}>
              {t('attention.discard')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
