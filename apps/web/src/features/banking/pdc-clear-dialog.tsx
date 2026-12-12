import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useBankingMutations } from './banking.queries';
import type { PdcDto } from './banking.types';

interface Props {
  cheque: PdcDto;
  today: string;
  currencyPrefix: string;
  onClose: () => void;
}

export function PdcClearDialog({ cheque, today, currencyPrefix, onClose }: Props) {
  const { t } = useTranslation(['banking', 'common']);
  const [date, setDate] = useState(today);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const { transitionPdc } = useBankingMutations();
  const valid = date >= cheque.chequeDate && date <= today;

  async function clear() {
    if (!valid || submitting.current) {
      return;
    }

    submitting.current = true;
    setError('');

    try {
      const result = await transitionPdc.mutateAsync({
        pdcId: cheque.id,
        payload: { event: 'CLEAR', actionDate: date, allocationMode: 'pro_rata' },
      });

      toast.success(t('banking:pdc.clearedPosted', { voucherNo: result.pdc.settlementVoucherNo }));
      onClose();
    } catch (cause) {
      submitting.current = false;
      setError(apiErrorMessage(cause));
    }
  }

  function cancel() {
    if (!submitting.current) {
      onClose();
    }
  }

  return (
    <SheetDialog isOpen size="md" title={t('banking:pdc.clearPost')} onClose={cancel}>
      <div className="space-y-4 text-sm">
        <p className="break-words">{cheque.partyName} · {cheque.issuingBankName} · {cheque.chequeNumber}</p>
        <p className="font-mono-num text-lg font-semibold">{formatDisplayCurrency(cheque.amount, currencyPrefix)}</p>
        {cheque.chequeDate > today && <p role="alert">{t('banking:pdc.future', { date: cheque.chequeDate })}</p>}
        <DatePicker required label={t('banking:pdc.clearDate')} value={date} min={cheque.chequeDate} max={today}
          disabled={transitionPdc.isPending} onChange={value => {
            setDate(value);
            setError('');
          }}
        />
        {error && <p role="alert" className="text-rose-700 dark:text-rose-300">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={transitionPdc.isPending} onClick={cancel}>{t('common:actions.cancel')}</Button>
          <Button disabled={!valid || transitionPdc.isPending} onClick={() => void clear()}>{t('banking:pdc.clearPost')}</Button>
        </div>
      </div>
    </SheetDialog>
  );
}
