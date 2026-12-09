import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';

interface OctalImportConfirmProps {
  rowCount: number;
  totals: string | null;
  isSubmitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function OctalImportConfirm({ rowCount, totals, isSubmitting, onConfirm, onCancel }: OctalImportConfirmProps) {
  const { t } = useTranslation(['platform', 'common']);

  return (
    <div role="alertdialog" aria-label={t('octal.confirm.title')} className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
      <p className="font-semibold text-zinc-950 dark:text-white">
        {t(totals ? 'octal.confirm.messageTotals' : 'octal.confirm.message', { count: rowCount, totals })}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={isSubmitting} onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
        <Button variant="primary" disabled={isSubmitting} onClick={onConfirm}>
          {isSubmitting ? t('octal.importing') : t('octal.confirm.action')}
        </Button>
      </div>
    </div>
  );
}
