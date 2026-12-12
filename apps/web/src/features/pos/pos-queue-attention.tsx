import { useTranslation } from 'react-i18next';
import { formatDisplayDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { useDateFormat } from '../../components/ui/date-text';
import type { QueuedPosOrder } from './pos-offline-queue';

export interface PosQueueAttentionProps {
  items: QueuedPosOrder[];
  legacyItems: QueuedPosOrder[];
  onReview: (clientOfflineId: string) => void;
  onDiscard: (clientOfflineId: string) => void;
  onAdoptLegacy: (clientOfflineId: string) => void;
  onDiscardLegacy: (clientOfflineId: string) => void;
}

export function PosQueueAttention({ items, legacyItems, onReview, onDiscard, onAdoptLegacy, onDiscardLegacy }: PosQueueAttentionProps) {
  const { t } = useTranslation('pos');
  const dateFormat = useDateFormat();
  const failed = items.filter((item) => item.failedMessage);
  const count = failed.length + legacyItems.length;

  if (count === 0) {
    return null;
  }

  function confirmThen(message: string, run: () => void) {
    if (window.confirm(message)) {
      run();
    }
  }

  return (
    <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
      <p className="font-semibold">{t('attention.heading', { count })}</p>
      <ul className="space-y-2">
        {failed.map((item) => (
          <li key={item.clientOfflineId} className="flex items-center justify-between gap-3">
            <span>
              {item.payload.lines.length} · {item.failedMessage}
            </span>
            {item.reviewPrices && (
              <Button size="sm" variant="primary" onClick={() => onReview(item.clientOfflineId)}>
                {t('attention.reviewPrices')}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => confirmThen(t('attention.confirmDiscard'), () => onDiscard(item.clientOfflineId))}>
              {t('attention.discard')}
            </Button>
          </li>
        ))}
        {legacyItems.map((item) => (
          <li key={item.clientOfflineId} className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {t('attention.older', { date: formatDisplayDate(item.payload.saleDate, dateFormat), count: item.payload.lines.length, total: item.summaryTotal })}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => confirmThen(t('attention.confirmSync'), () => onAdoptLegacy(item.clientOfflineId))}>
                {t('attention.syncHere')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => confirmThen(t('attention.confirmDiscard'), () => onDiscardLegacy(item.clientOfflineId))}>
                {t('attention.discard')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
