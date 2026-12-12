import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { todayPktIsoDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { SalesOrderRegister } from './sales.api';
import type { useSalesPipelineMutations } from './sales.queries';

interface Props {
  order: SalesOrderRegister['orders'][number];
  notes: SalesOrderRegister['dispatches'];
  mutation: ReturnType<typeof useSalesPipelineMutations>['invoiceOrder'];
  busy: boolean;
}

export function DispatchInvoiceAction({ order, notes, mutation, busy }: Props) {
  const { t } = useTranslation(['sales', 'common']);
  const [version, setVersion] = useState<number>();
  const sending = useRef(false);
  const stale = version !== undefined && version !== order.version;
  const review = notes.length > 1 || order.status === 'partially_dispatched' || order.status === 'partially_invoiced';

  function issue(dispatchId?: string) {
    if (busy || sending.current || stale) {
      return;
    }

    sending.current = true;
    mutation.mutate({ orderId: order.id, expectedVersion: order.version, invoiceDate: todayPktIsoDate(), dispatchId }, {
      onSettled: () => {
        sending.current = false;
      },
      onSuccess: () => setVersion(undefined),
    });
  }

  return (
    <>
      <Button size="xs" variant="primary" disabled={busy} onClick={() => review ? setVersion(order.version) : issue()}>
        {review ? t('pipeline.billDispatched') : t('print.invoice')}
      </Button>
      {version !== undefined && (
        <SheetDialog isOpen title={t('pipeline.billDispatched')} subtitle={order.docNumber + ' · ' + order.customerName}
          onClose={() => !mutation.isPending && setVersion(undefined)}>
          {stale ? <p role="alert">{t('pipeline.outdatedDraft')}</p> : (
            <fieldset className="min-w-0 space-y-4" disabled={busy}>
              <p className="text-sm">{notes.length > 1 ? t('pipeline.billNotesInfo') : t('pipeline.billQuantities')}</p>
              <ul className="divide-y divide-zinc-950/10 dark:divide-white/10">
                {notes.map(note => (
                  <li key={note.id} className="space-y-2 py-3 text-sm wrap-anywhere">
                    <p className="font-medium">{note.docNumber} · <DateText value={note.docDate} /> · {note.warehouse}</p>
                    {note.quantities.map((line, index) => (
                      <div key={index} className="flex justify-between gap-2">
                        <span>{line.code} · {line.name}</span>
                        <strong className="font-mono-num">{line.qty}</strong>
                      </div>
                    ))}
                    {notes.length > 1 && (
                      <Button size="sm" variant="outline" onClick={() => issue(note.id)}>{t('pipeline.billNote', { number: note.docNumber })}</Button>
                    )}
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button size="sm" disabled={mutation.isPending} onClick={() => setVersion(undefined)}>{t('common:actions.cancel')}</Button>
            {!stale && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => issue()}>
                {notes.length > 1 ? t('pipeline.billAllNotes') : t('print.invoice')}
              </Button>
            )}
          </div>
        </SheetDialog>
      )}
    </>
  );
}
