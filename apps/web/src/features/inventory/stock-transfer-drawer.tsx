import { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { attemptFor, exceedsCombinedStock, type TransferAttempts } from './stock-transfer-plan';
import { StockTransferLine, type TransferLine } from './stock-transfer-line';
import { useWarehouseMutations, useWarehousesOverview } from './warehouses.queries';

export interface StockTransferDrawerProps {
  isOpen: boolean;
  initialProductId?: string;
  onClose: () => void;
}

function newLine(productId = ''): TransferLine {
  return { key: crypto.randomUUID(), productId, qty: '1' };
}

export function StockTransferDrawer({ isOpen, initialProductId, onClose }: StockTransferDrawerProps) {
  const { t } = useTranslation(['inventory', 'common']);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<TransferLine[]>(() => [newLine(initialProductId)]);
  const [isPosting, setIsPosting] = useState(false);
  const { transferStock } = useWarehouseMutations();
  const { data } = useWarehousesOverview();
  const locations = (data?.warehouses ?? []).filter((w) => w.status === 'active' && w.warehouseType !== 'quarantine_claim');
  const options = locations.map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` }));
  const attempts = useRef<TransferAttempts>(new Map());
  const hasOverQty = Boolean(data && exceedsCombinedStock(lines, data.stockByLocation, fromId, attempts.current));
  const isReady =
    Boolean(fromId && toId && fromId !== toId) &&
    lines.every((l) => l.productId && Number(l.qty) > 0) &&
    !hasOverQty;

  const isLocked = attempts.current.size > 0;

  function changeHeader(apply: () => void) {
    if (isLocked) {
      return;
    }

    apply();
  }

  function changeLine(line: TransferLine, next: TransferLine) {
    if (isLocked) {
      return;
    }

    setLines((prev) => prev.map((l) => (l.key === line.key ? next : l)));
  }

  function removeLine(line: TransferLine) {
    if (isLocked) {
      return;
    }

    setLines((prev) => prev.filter((l) => l.key !== line.key));
  }

  async function postLines() {
    if (!data || !isReady || isPosting) {
      return;
    }

    setIsPosting(true);

    try {
      for (const line of lines) {
        const res = await transferStock.mutateAsync(attemptFor(attempts.current, line, { today: data.today, fromId, toId, notes }));

        attempts.current.delete(line.key);
        setLines((prev) => prev.filter((l) => l.key !== line.key));
        toast.success(t('drawers.transfer.toast.transferred', { count: res.transfer.qtyBase, number: res.transfer.transferNumber }));
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setIsPosting(false);
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => void postLines());

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} title={t('drawers.transfer.title')} subtitle={t('drawers.transfer.subtitle')}>
      {!data ? (
        <p className="py-6 text-center text-sm text-zinc-500">{t('warehouses.loading')}</p>
      ) : (
        <form className="space-y-4" {...formProps}>
          <div className="grid grid-cols-2 gap-3">
            <Select
              label={t('drawers.transfer.from')}
              placeholder={t('drawers.transfer.pickLocation')}
              value={fromId}
              onChange={(v) => changeHeader(() => setFromId(v))}
              options={options}
            />
            <Select
              label={t('drawers.transfer.to')}
              placeholder={t('drawers.transfer.pickLocation')}
              value={toId}
              onChange={(v) => changeHeader(() => setToId(v))}
              options={options.filter((o) => o.value !== fromId)}
            />
          </div>
          {lines.map((line) => (
            <StockTransferLine
              key={line.key}
              line={line}
              data={data}
              fromId={fromId}
              toId={toId}
              canRemove={lines.length > 1}
              onChange={(next) => changeLine(line, next)}
              onRemove={() => removeLine(line)}
            />
          ))}
          {isLocked && <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-300">{t('drawers.transfer.pendingRetry')}</p>}
          <Button type="button" size="xs" variant="outline" disabled={isLocked} onClick={() => setLines((prev) => [...prev, newLine()])}>
            <Plus className="size-3" /> {t('drawers.transfer.addProduct')}
          </Button>
          <Input label={t('common:fields.notes')} value={notes} onChange={(e) => changeHeader(() => setNotes(e.target.value))} placeholder={t('drawers.transfer.notesPlaceholder')} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common:actions.cancel')}
            </Button>
            <Button {...postButtonProps} disabled={!isReady || isPosting}>
              {isPosting ? t('common:states.posting') : t('drawers.transfer.post')}
            </Button>
          </div>
        </form>
      )}
    </SheetDialog>
  );
}
