import { Button } from '../../components/ui/button';

interface OctalImportConfirmProps {
  rowCount: number;
  totals: string | null;
  isSubmitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function OctalImportConfirm({ rowCount, totals, isSubmitting, onConfirm, onCancel }: OctalImportConfirmProps) {
  return (
    <div role="alertdialog" aria-label="Confirm import" className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
      <p className="font-semibold text-zinc-950 dark:text-white">
        Import {rowCount} {rowCount === 1 ? 'row' : 'rows'}{totals ? ` (${totals})` : ''}? This cannot be undone.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={isSubmitting} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={isSubmitting} onClick={onConfirm}>
          {isSubmitting ? 'Importing...' : 'Confirm import'}
        </Button>
      </div>
    </div>
  );
}
