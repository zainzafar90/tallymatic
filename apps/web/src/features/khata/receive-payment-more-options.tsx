import { useTranslation } from 'react-i18next';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { InvoiceView } from './khata.types';
import { ReceivePaymentBills } from './receive-payment-bills';
import type { SplitMode } from './receive-payment-plan';
import type { ReceiveFormValues } from './receive-payment-request';

export interface ReceivePaymentMoreOptionsProps {
  values: ReceiveFormValues;
  activeBankCode: string;
  activeChequeDate: string;
  bankAccounts: Array<{ code: string; name: string }>;
  openInvoices: InvoiceView[];
  picks: Record<string, string>;
  showSplit: boolean;
  onPatch: (patch: Partial<ReceiveFormValues>) => void;
  onPick: (invoiceId: string, value: string) => void;
}

export function ReceivePaymentMoreOptions({
  values, activeBankCode, activeChequeDate, bankAccounts, openInvoices, picks, showSplit, onPatch, onPick,
}: ReceivePaymentMoreOptionsProps) {
  const { t } = useTranslation('ledger');
  const isCheque = values.method === 'cheque';

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 p-3.5 dark:border-white/10">
      <ReceivePaymentBills invoices={openInvoices} picks={picks} onChange={onPick} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {values.method !== 'cash' && (
          <Select
            label={t('receive.bankAccount')}
            value={activeBankCode}
            options={bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))}
            onChange={(bankCode) => onPatch({ bankCode })}
          />
        )}

        <Input label={t('receive.wht')} inputMode="decimal" isMono value={values.wht} onChange={(e) => onPatch({ wht: e.target.value })} />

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
      </div>

      <label className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
        <input
          type="checkbox"
          checked={isCheque}
          onChange={(e) => onPatch({ method: e.target.checked ? 'cheque' : 'bank' })}
        />
        {t('receive.cheque')}
      </label>

      {isCheque && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input label={t('receive.chequeNo')} value={values.chequeNo} onChange={(e) => onPatch({ chequeNo: e.target.value })} />
          <Input label={t('receive.chequeBank')} value={values.chequeBank} onChange={(e) => onPatch({ chequeBank: e.target.value })} />
          <Input type="date" label={t('receive.chequeDate')} value={activeChequeDate} onChange={(e) => onPatch({ chequeDate: e.target.value })} />
        </div>
      )}

      <Input label={t('receive.notes')} value={values.notes} maxLength={500} onChange={(e) => onPatch({ notes: e.target.value })} />
    </div>
  );
}
