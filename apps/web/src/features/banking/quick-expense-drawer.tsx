import { useTranslation } from 'react-i18next';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useBankingOverview } from './banking.queries';
import { QuickExpenseForm } from './quick-expense-form-view';

export interface QuickExpenseDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function QuickExpenseDrawer({ open, onClose }: QuickExpenseDrawerProps) {
  const { t } = useTranslation('banking');
  const overview = useBankingOverview();

  return (
    <SheetDialog isOpen={open} title={t('quickExpense.title')} size="md" onClose={onClose}>
      {overview.data && <QuickExpenseForm data={overview.data} onClose={onClose} />}
      {!overview.data && overview.isError && (
        <QueryErrorState title={t('quickExpense.loadFailed')} error={overview.error} onRetry={() => void overview.refetch()} />
      )}
      {!overview.data && !overview.isError && (
        <p className="py-8 text-center text-sm text-zinc-500">{t('quickExpense.loading')}</p>
      )}
    </SheetDialog>
  );
}
