import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useAllocateReceiptAdvanceMutation, useOffsetSalesCreditMutation } from './sales-register.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface AllocateAdvanceTarget {
  receiptId: string;
  voucherNo: string;
  customerName: string;
  unallocated: number;
  defaultDate: string;
}

export function ReceiptAllocateDrawer({
  target,
  currencyPrefix,
  onClose,
}: {
  target: AllocateAdvanceTarget | null;
  currencyPrefix: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['sales', 'common']);
  const [allocationDate, setAllocationDate] = useState(target?.defaultDate ?? '');
  const [allocationMode, setAllocationMode] = useState<'pro_rata' | 'priority_waterfall'>('pro_rata');
  const allocMut = useAllocateReceiptAdvanceMutation();
  const idemKeyRef = useRef(crypto.randomUUID());

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (!target) {
      return;
    }

    try {
      const res = await allocMut.mutateAsync({
        receiptId: target.receiptId,
        payload: {
          allocationDate: allocationDate || target.defaultDate,
          allocationMode,
          idempotencyKey: idemKeyRef.current,
        },
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(t('allocate.toast.applied', { amount: isolateLtr(formatDisplayCurrency(res.allocation.appliedAmount, currencyPrefix)) }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(target)}
      title={target ? t('allocate.titleWithNo', { voucherNo: target.voucherNo }) : t('allocate.title')}
      subtitle={target ? t('allocate.subtitle', { customer: target.customerName, amount: isolateLtr(formatDisplayCurrency(target.unallocated, currencyPrefix)) }) : undefined}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Input type="date" label={t('allocate.allocationDate')} value={allocationDate} onChange={(e) => setAllocationDate(e.target.value)} required />
        <Select
          label={t('record.form.splitMethod')}
          value={allocationMode}
          onChange={(v) => setAllocationMode(v as 'pro_rata' | 'priority_waterfall')}
          options={[
            { value: 'pro_rata', label: t('record.form.proRata') },
            { value: 'priority_waterfall', label: t('record.form.priorityOrder') },
          ]}
        />
        <p className="text-xs text-zinc-500">
          {t('allocate.hint')}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" disabled={allocMut.isPending}>
            {allocMut.isPending ? t('allocate.applying') : t('allocate.applyToOpen')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}

export interface CreditOffsetTarget {
  creditId: string;
  creditNumber: string;
  customerId: string;
  customerName: string;
  availableCredit: number;
  defaultDate: string;
}

export function CreditOffsetDrawer({
  target,
  openInvoices,
  currencyPrefix,
  onClose,
}: {
  target: CreditOffsetTarget | null;
  openInvoices: Array<{ id: string; invoiceNumber: string; balanceDue: number }>;
  currencyPrefix: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['sales', 'common']);
  const [targetInvoiceId, setTargetInvoiceId] = useState(openInvoices[0]?.id ?? '');
  const [offsetDate, setOffsetDate] = useState(target?.defaultDate ?? '');
  const [amountMajor, setAmountMajor] = useState('');
  const offsetMut = useOffsetSalesCreditMutation();
  const idemKeyRef = useRef(crypto.randomUUID());

  const activeInvoiceId = openInvoices.some((i) => i.id === targetInvoiceId) ? targetInvoiceId : (openInvoices[0]?.id ?? '');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (!target || !activeInvoiceId) {
      return;
    }

    try {
      const res = await offsetMut.mutateAsync({
        creditId: target.creditId,
        payload: {
          offsetDate: offsetDate || target.defaultDate,
          targetInvoiceId: activeInvoiceId,
          amountMajor: amountMajor.trim() || undefined,
          idempotencyKey: idemKeyRef.current,
        },
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(t('allocate.toast.creditApplied', { amount: isolateLtr(formatDisplayCurrency(res.offset.appliedAmount, currencyPrefix)) }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(target)}
      title={target ? t('allocate.creditTitleWithNo', { creditNumber: target.creditNumber }) : t('allocate.creditTitle')}
      subtitle={target ? t('allocate.creditSubtitle', { customer: target.customerName, amount: isolateLtr(formatDisplayCurrency(target.availableCredit, currencyPrefix)) }) : undefined}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {openInvoices.length === 0 ? (
          <p className="text-xs text-zinc-500">{t('allocate.noOpenInvoices')}</p>
        ) : (
          <>
            <Select
              searchable
              label={t('allocate.targetInvoice')}
              placeholder={t('allocate.searchInvoice')}
              value={activeInvoiceId}
              onChange={setTargetInvoiceId}
              options={openInvoices.map((inv) => ({
                value: inv.id,
                label: t('allocate.invoiceOption', { number: inv.invoiceNumber, balance: formatDisplayCurrency(inv.balanceDue, currencyPrefix) }),
              }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input type="date" label={t('allocate.offsetDate')} value={offsetDate} onChange={(e) => setOffsetDate(e.target.value)} required />
              <Input label={t('allocate.amountBlankMax')} value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} placeholder={t('allocate.autoMax')} isMono />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
              <Button type="submit" disabled={offsetMut.isPending}>
                {offsetMut.isPending ? t('allocate.applying') : t('allocate.applyCredit')}
              </Button>
            </div>
          </>
        )}
      </form>
    </SheetDialog>
  );
}
