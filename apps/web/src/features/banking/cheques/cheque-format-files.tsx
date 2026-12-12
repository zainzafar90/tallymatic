import type { ChequeFormat } from '@tezaccount/shared';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../../components/ui/button';
import { parseFormatFile } from './cheque-layout';

interface Props {
  saved?: ChequeFormat;
  onImport: (item: ChequeFormat) => void;
  onDelete: (name: string) => void;
}

export function ChequeFormatFiles({ saved, onImport, onDelete }: Props) {
  const { t } = useTranslation(['banking', 'common']);
  const picker = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<string>();
  const [reading, setReading] = useState(false);
  const confirming = saved && deleting === saved.name;

  function download() {
    if (!saved) {
      return;
    }

    const link = document.createElement('a');

    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(saved, null, 2));
    link.download = 'cheque-format-' + saved.name.replace(/[^\p{L}\p{N}_-]+/gu, '-') + '.json';
    link.click();
  }

  async function importFile(file: File) {
    setReading(true);
    setDeleting(undefined);

    try {
      const parsed = file.size <= 16384 && parseFormatFile(await file.text());

      if (!parsed) {
        toast.error(t('printing.invalidFile'));

        return;
      }

      onImport(parsed);
      toast.success(t('printing.imported'));
    } catch {
      toast.error(t('printing.invalidFile'));
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-600 dark:text-zinc-300">{t('printing.filesHint')}</p>
      <input type="file" hidden ref={picker} accept="application/json,.json"
        onChange={e => {
          const file = e.currentTarget.files?.[0];

          e.currentTarget.value = '';

          if (file) {
            void importFile(file);
          }
        }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" onClick={() => picker.current?.click()} disabled={reading}>{t('printing.importFile')}</Button>
        {saved && (
          <>
            <Button size="xs" onClick={download}>{t('printing.exportFile')}</Button>
            <Button size="xs" variant="dangerOutline" onClick={() => setDeleting(saved.name)}>
              {t('printing.remove')}
            </Button>
          </>
        )}
      </div>
      {confirming && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="wrap-anywhere">{t('printing.removePrompt', { name: saved.name })}</span>
          <Button size="xs" onClick={() => setDeleting(undefined)}>{t('common:actions.cancel')}</Button>
          <Button size="xs" variant="danger" onClick={() => {
            setDeleting(undefined);
            onDelete(saved.name);
          }}>{t('printing.removeConfirm')}</Button>
        </div>
      )}
    </div>
  );
}
