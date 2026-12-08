import { useTranslation } from 'react-i18next';
import { AlertCircle } from 'lucide-react';
import { formatApiError } from '../../app/api-error-message';
import { Button } from './button';

export interface QueryErrorStateProps {
  title: string;
  error?: unknown;
  onRetry?: () => void;
}

export function QueryErrorState({ title, error, onRetry }: QueryErrorStateProps) {
  const { t } = useTranslation('common');
  const detail = formatApiError(error, t);

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300"
    >
      <div className="flex items-center gap-2">
        <AlertCircle className="size-4 shrink-0" />
        <span>{detail ? `${title}: ${detail}` : title}</span>
      </div>
      {onRetry && (
        <Button size="xs" variant="outline" onClick={onRetry}>
          {t('actions.retry')}
        </Button>
      )}
    </div>
  );
}
