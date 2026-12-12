import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CURRENCY_BY_CODE, formatMinor, type ReviewCommand, type ReviewTarget } from '@tezaccount/shared';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { StatusBadge } from '../../components/ui/status-badge';

interface Review {
  number: string;
  date: string;
  party: string;
  status: string;
  totalMinor: string;
  currency: string;
  canDecide: boolean;
  canAccept: boolean;
  reason: string | null;
  items: { product: string; code: string; quantity: string; amountMinor: string }[];
}

interface Props extends ReviewTarget {
  status: string;
}

export function ReviewOption({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation('common');

  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm text-zinc-900 dark:text-zinc-100">
      <input className="mt-1 accent-emerald-700" type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>
        {t('review.request')}
        {checked && <span className="block text-xs text-zinc-600 dark:text-zinc-300">{t('review.warning')}</span>}
      </span>
    </label>
  );
}

export function DocumentReviewButton({ id, type, status }: Props) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);

  if (!['pending_approval', 'awaiting_acceptance', 'review_rejected', 'accepted', 'customer_declined'].includes(status) && !(status === 'rejected' && type !== 'SQ')) {
    return null;
  }

  return (
    <>
      <Button size="xs" variant="outline" onClick={() => setOpen(true)}>{t('review.title')}</Button>
      {open && <ReviewDialog target={{ type, id }} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReviewDialog({ target, onClose }: { target: ReviewTarget; onClose: () => void }) {
  const { t } = useTranslation('common');
  const client = useQueryClient();
  const key = useRef(crypto.randomUUID());
  const submitting = useRef(false);
  const [reason, setReason] = useState('');
  const [declined, setDeclined] = useState(false);
  const [choice, setChoice] = useState<'approve' | 'reject' | null>(null);
  const path = '/api/document-reviews/' + target.type + '/' + target.id;
  const query = useQuery({
    queryKey: ['document-review', target], queryFn: ({ signal }) => requestJson<Review>(path, { signal }),
    gcTime: 0, retry: false,
  });
  const doc = query.data;
  const mutation = useMutation({
    mutationFn: (command: ReviewCommand) => requestJson<{ status: string }>(path, {
      method: 'POST', body: JSON.stringify(command), headers: { 'Idempotency-Key': key.current },
    }),
    onSuccess: () => {
      toast.success(t('review.saved'));
      onClose();
    },
    onError: () => {
      submitting.current = false;
    },
    onSettled: () => {
      for (const queryKey of [
        queryKeys.governanceOverview, queryKeys.salesPipeline, queryKeys.purchases, queryKeys.dashboardRoot,
        ['quotations'], ['quotation-detail', target.id], ['document-review', target],
      ]) {
        void client.invalidateQueries({ queryKey });
      }
    },
  });
  const submitLabel = {
    decline: t('review.submit_decline'),
    approve: t('review.submit_approve'), reject: t('review.submit_reject'), accept: t('review.submit_accept'),
  };
  const response = declined ? 'decline' : 'accept';
  const action = doc?.canAccept ? response : choice;
  const enabled = doc?.canAccept || doc?.canDecide;
  const negative = action === 'reject' || action === 'decline';
  const incomplete = action !== 'approve' && !reason.trim();
  const busy = mutation.isPending || query.isFetching;

  function submit() {
    if (!action || !enabled || incomplete || busy || submitting.current) {
      return;
    }

    submitting.current = true;
    mutation.mutate(action === 'approve' ? { action } : { action, reason });
  }

  function money(minor: string) {
    const currency = doc?.currency ?? 'PKR';
    const digits = CURRENCY_BY_CODE.get(currency)?.minorDigits ?? 2;

    return digits === 0 ? currency + ' ' + BigInt(minor).toLocaleString('en-US') : formatMinor(BigInt(minor), currency, digits);
  }

  return (
    <SheetDialog isOpen size="md" title={t('review.title')} onClose={() => !submitting.current && onClose()}>
      {query.isPending && <p role="status">{t('review.loading')}</p>}
      {query.isError && <QueryErrorState title={t('review.failed')} error={query.error} onRetry={() => void query.refetch()} />}
      {doc && !query.isError && (
        <div className="space-y-4 text-sm text-zinc-800 dark:text-zinc-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b className="wrap-anywhere">{doc.number} · {doc.party}</b>
            <StatusBadge status={doc.status} />
          </div>
          <DateText value={doc.date} />
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-700">
            {doc.items.map((item, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="wrap-anywhere">{item.code} · {item.product} × {item.quantity.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}</span>
                <bdi className="font-mono-num">{money(item.amountMinor)}</bdi>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-2 font-semibold">
            {t('fields.total')} <bdi className="font-mono-num">{money(doc.totalMinor)}</bdi>
          </p>
          {doc.reason && <p className="wrap-anywhere">{doc.reason}</p>}
          {!doc.canDecide && doc.status === 'pending_approval' && <p>{t('review.wait')}</p>}
          {doc.canDecide && (
            <div className="flex flex-wrap gap-2">
              {(['approve', 'reject'] as const).map(option => (
                <Button key={option} size="sm" variant={choice === option ? 'dark' : 'outline'} disabled={busy}
                  aria-pressed={choice === option} onClick={() => {
                    setChoice(option);
                    key.current = crypto.randomUUID();
                  }}>
                  {option === 'approve' ? t('review.approve') : t('review.reject')}
                </Button>
              ))}
            </div>
          )}
          {doc.canAccept && (
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={declined} disabled={busy} onChange={e => {
                setDeclined(e.target.checked);
                setReason('');
                key.current = crypto.randomUUID();
              }} />
              {t('review.submit_decline')}
            </label>
          )}
          {enabled && action && (
            <>
              {action !== 'approve' && (
                <Input label={action === 'accept' ? t('review.confirmation') : t('review.reason')}
                  value={reason} disabled={busy} maxLength={500} required onChange={e => {
                    setReason(e.target.value);
                    key.current = crypto.randomUUID();
                  }} />
              )}
              {negative && <p>{t('review.final')}</p>}
              <Button variant={negative ? 'danger' : 'primary'} disabled={busy || incomplete} onClick={submit}>
                {submitLabel[action]}
              </Button>
            </>
          )}
          {mutation.isError && <p role="alert">{apiErrorMessage(mutation.error)}</p>}
        </div>
      )}
    </SheetDialog>
  );
}
