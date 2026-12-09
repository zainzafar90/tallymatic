import { useTranslation } from 'react-i18next';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { InvoiceView } from './khata.types';
import { ReceivePaymentBills } from './receive-payment-bills';
import type { SplitMode } from './receive-payment-plan';
import type { ReceiveFormValues } from './receive-payment-request';

export interface ReceivePaymentMoreOptionsProps {
  values: ReceiveFormValues;
  isPdc: boolean;
  openInvoices: InvoiceView[];
  picks: Record<string, string>;
  showSplit: boolean;
  onPatch: (patch: Partial<ReceiveFormValues>) => void;
  onPick: (invoiceId: string, value: string) => void;
}

export function ReceivePaymentMoreOptions({
  values, isPdc, openInvoices, picks, showSplit, onPatch, onPick,
}: ReceivePaymentMoreOptionsProps) {
  const { t } = useTranslation('ledger');

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 p-3.5 dark:border-white/10">
      {isPdc ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('receive.chequeOldest')}</p>
      ) : (
        <>
          <ReceivePaymentBills invoices={openInvoices} picks={picks} onChange={onPick} />
          <Input label={t('receive.wht')} inputMode="decimal" isMono value={values.wht} onChange={(e) => onPatch({ wht: e.target.value })} />
        </>
      )}

      {showSplit && (
        <Select
          label={t('receive.split')}
          value={values.splitMode}
          options={[
            { value: 'pro_rata', label: t('receive.splitProportional') },
            { value: 'priority_waterfall', label: t('receive.splitPriority') },
          ]}
          onChange={(splitMode) => onPatch({ splitMode: splitMode as SplitMode })}
        />
      )}

      <Input label={t('receive.notes')} value={values.notes} maxLength={500} onChange={(e) => onPatch({ notes: e.target.value })} />
    </div>
  );
}
