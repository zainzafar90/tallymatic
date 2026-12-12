import { useTranslation } from 'react-i18next';
import { QueryErrorState } from '../../components/ui/query-error-state';
import type { PreviewState } from './sales-preview.api';

export function InvoicePreviewFeedback({ state }: { state: PreviewState }) {
  const { t } = useTranslation('sales');

  if (state.status === 'error') {
    return <QueryErrorState title={t('newInvoice.previewFailed')} error={state.error} onRetry={state.retry} />;
  }

  if (state.status === 'loading') {
    return <p role="status" className="text-xs text-zinc-500 dark:text-zinc-400">{t('newInvoice.updatingTotal')}</p>;
  }

  return null;
}
