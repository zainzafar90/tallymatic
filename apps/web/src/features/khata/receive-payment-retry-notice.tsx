import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';

export interface ReceivePaymentRetryNoticeProps {
  onStartOver: () => void;
}

export function ReceivePaymentRetryNotice({ onStartOver }: ReceivePaymentRetryNoticeProps) {
  const { t } = useTranslation('ledger');

  return (
    <div role="alert" className="space-y-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
      <p>{t('receive.retryNotice')}</p>
      <Button type="button" size="xs" variant="outline" onClick={onStartOver}>{t('receive.startOver')}</Button>
    </div>
  );
}
