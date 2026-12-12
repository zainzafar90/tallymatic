import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { chequeFormatSchema, type ChequeFormat } from '@tezaccount/shared';
import { Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../../app/api-error-message';
import { requestJson } from '../../../app/http-client';
import { queryKeys } from '../../../app/query-keys';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Select } from '../../../components/ui/select';
import { SheetDialog } from '../../../components/ui/sheet-dialog';
import { ChequeFormatFiles } from './cheque-format-files';
import { ChequeFormatFields } from './cheque-format-fields';
import { defaultFormat, readFormats, validLayout, type ChequeDetails } from './cheque-layout';
import { ChequeLeaf, prepareCheque } from './cheque-leaf';

interface Preview {
  cheque: ChequeDetails;
  version: string;
  requestCount: number;
  recent: { requestedAt: string; reason: string | null }[];
}

interface Props {
  storageKey: string;
  cheque?: ChequeDetails;
  today: string;
  onClose: () => void;
}

export function ChequeFormatDialog({ storageKey, cheque, today, onClose }: Props) {
  const { t } = useTranslation('banking');
  const [library, setLibrary] = useState(() => readFormats(storageKey));
  const { formats } = library;
  const [selected, setSelected] = useState('');
  const [format, setFormat] = useState(defaultFormat);
  const [background, setBackground] = useState('');
  const [showScan, setShowScan] = useState(true);
  const [reason, setReason] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const leaf = useRef<SVGSVGElement>(null);
  const client = useQueryClient();
  const queryKey = [...queryKeys.banking, 'cheque-preview', cheque?.id];
  const path = '/api/banking/pdcs/' + cheque?.id + '/print';
  const preview = useQuery({
    queryKey, enabled: Boolean(cheque), gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const current = await requestJson<Preview>(path + '?history=1', { signal, cache: 'no-store' });

      if (!cheque || !current.cheque || (Object.keys(current.cheque) as (keyof ChequeDetails)[]).some(key => current.cheque[key] !== cheque[key])) {
        throw new Error(t('printing.changed'));
      }

      return current;
    },
  });
  const print = useMutation({
    mutationFn: async ({ version, requestCount }: Preview) => {
      if (!frame.current || !leaf.current || !prepareCheque(frame.current, leaf.current, format)) {
        throw new Error(t('printing.overflow'));
      }

      const result = await requestJson<Preview>(path, {
        method: 'POST',
        body: JSON.stringify({ version, expectedCount: requestCount, confirmReprint: requestCount > 0, reason: reason.trim() || undefined }),
      });

      if (result.requestCount !== requestCount + 1 || result.version !== version) {
        throw new Error(t('printing.changed'));
      }

      return result;
    },
    onSuccess: result => {
      client.setQueryData(queryKey, result);
      setReason('');
      frame.current?.contentWindow?.print();
    },
    onError: err => {
      frame.current?.contentDocument?.body.replaceChildren();
      setReason('');
      toast.error(apiErrorMessage(err));
      void client.invalidateQueries({ queryKey });
    },
  });

  useEffect(() => () => {
    if (background) {
      URL.revokeObjectURL(background);
    }
  }, [background]);

  const sample = { partyName: t('printing.sample'), chequeDate: today, chequeNumber: 'Sample', amountMinor: '1234567' };
  const valid = validLayout(format);
  const history = preview.data;
  const reprint = Boolean(history?.requestCount);
  const canRequest = valid && history && !preview.isError && !preview.isFetching && (!reprint || Boolean(reason.trim()));
  const subtitle = cheque ? [cheque.issuingBankName, cheque.chequeNumber, cheque.partyName].join(' · ') : t('printing.sample');

  function openFormat(name: string) {
    setSelected(name);
    setFormat(formats.find(f => f.name === name) ?? defaultFormat);
  }

  function persist(next: ChequeFormat[], active: ChequeFormat) {
    try {
      if (!library.writable || storageKey !== library.key || localStorage.getItem(storageKey) !== library.raw) {
        toast.error(t('printing.stale'));

        return;
      }

      const raw = JSON.stringify(next);

      localStorage.setItem(storageKey, raw);
      setLibrary({ ...library, raw, formats: next });
      setSelected(active.name);
      setFormat(active);
      toast.success(active.name ? t('printing.saved') : t('printing.removed'));
    } catch {
      toast.error(t('printing.cannotSave'));
    }
  }

  function saveFormat() {
    const saved = chequeFormatSchema.parse(format);

    persist([saved, ...formats.filter(f => f.name !== saved.name)], saved);
  }

  if (storageKey !== library.key) {
    return null;
  }

  return (
    <SheetDialog isOpen title={cheque ? t('printing.print') : t('printing.formats')} subtitle={subtitle} size="xl" onClose={onClose}>
      <fieldset disabled={print.isPending} className="min-w-0 space-y-4 print:hidden">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label={t('printing.open')} value={selected} onChange={openFormat}
            options={[{ value: '', label: t('printing.new') }, ...formats.map(f => ({
              value: f.name, label: f.name, description: [f.bank, f.width + ' × ' + f.height + ' mm'].filter(Boolean).join(' · '),
            }))]}
          />
          <Input label={t('printing.name')} maxLength={64} value={format.name} onChange={e => setFormat({ ...format, name: e.target.value })} />
          <Input label={t('printing.bank')} maxLength={120} value={format.bank} onChange={e => setFormat({ ...format, bank: e.target.value })} />
        </div>
        {!cheque && (
          <ChequeFormatFiles saved={formats.find(f => f.name === selected)}
            onDelete={name => persist(formats.filter(f => f.name !== name), defaultFormat)}
            onImport={item => {
              setSelected('');
              setBackground('');
              setFormat(formats.some(f => f.name === item.name) ? { ...item, name: '' } : item);
            }} />
        )}
        <div className="rounded-xl bg-zinc-100 p-3 dark:bg-black/20">
          <div className="relative mx-auto max-w-xl bg-white shadow-sm ring-1 ring-black/10" dir="ltr">
            {showScan && background && <img src={background} alt="" className="absolute inset-0 h-full w-full opacity-60" />}
            {valid
              ? <ChequeLeaf ref={leaf} format={format} cheque={cheque ?? sample} />
              : <p role="alert" className="p-8 text-center text-sm text-rose-700">{t('printing.invalid')}</p>}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
            <label className="inline-flex flex-wrap items-center gap-2">
              {t('printing.scan')}
              <input
                type="file" accept="image/png,image/jpeg" className="max-w-full file:cursor-pointer file:font-semibold"
                onChange={e => {
                  const file = e.target.files?.[0];

                  setBackground(file && ['image/png', 'image/jpeg'].includes(file.type) ? URL.createObjectURL(file) : '');
                }}
              />
            </label>
            {background && (
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={showScan} onChange={e => setShowScan(e.target.checked)} />
                {t('printing.show')}
              </label>
            )}
          </div>
        </div>
        <ChequeFormatFields format={format} onChange={setFormat} />
        {preview.error && <p role="alert" className="text-sm text-rose-600">{apiErrorMessage(preview.error)}</p>}
        {history && (
          <div className="space-y-2 rounded-lg bg-zinc-50 p-3 text-xs dark:bg-white/5">
            <p role="status" className="font-semibold">{t('printing.requests', { total: history.requestCount })}</p>
            {history.recent.map(({ requestedAt, reason: note }, i) => (
              <p key={history.requestCount - i} className="break-words">
                #{history.requestCount - i} · <time dateTime={requestedAt}>{new Date(requestedAt).toLocaleString()}</time>
                {note && ' · ' + note}
              </p>
            ))}
            <p>{t('printing.audit')}</p>
            {reprint && (
              <Input label={t('printing.reason')} value={reason} required maxLength={240} onChange={e => setReason(e.target.value)} />
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-zinc-950/10 pt-3 dark:border-white/10">
          <p className="min-w-48 flex-1 text-xs leading-5 text-zinc-500 dark:text-zinc-400">{t('printing.hint')}</p>
          <Button size="sm" onClick={saveFormat} disabled={!valid || !format.name.trim()}>
            {formats.some(f => f.name === format.name.trim()) ? t('printing.update') : t('printing.save')}
          </Button>
          {cheque && (
            <Button size="sm" variant="primary" disabled={!canRequest || print.isPending} onClick={() => history && print.mutate(history)}>
              <Printer className="size-4" /> {reprint ? t('printing.reprint') : t('printing.print')}
            </Button>
          )}
        </div>
      </fieldset>
      <iframe ref={frame} title={t('printing.print')} aria-hidden tabIndex={-1} className="fixed -left-[2000px] top-0 h-px w-px border-0" />
    </SheetDialog>
  );
}
