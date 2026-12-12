import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { useDateFormat } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import type { LogClaimPayload } from './khata.api';
import type { ClaimResolutionKind, ClaimSurplusMode, InvoiceView } from './khata.types';

export interface WarrantyClaimDrawerProps {
  customerId: string;
  invoices: InvoiceView[];
  today: string;
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (payload: LogClaimPayload) => void;
}

export function WarrantyClaimDrawer({ customerId, invoices, today, isSubmitting, onCancel, onSubmit }: WarrantyClaimDrawerProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const { currencyPrefix } = useLocale();
  const dateFormat = useDateFormat();
  const available = invoices.map(inv => ({ ...inv, lines: inv.lines.filter(l => (l.claimableQty ?? l.qty) >= 1) }));
  const firstInvoice = available.find(inv => inv.lines.length > 0);
  const firstLine = firstInvoice?.lines[0];

  const [invoiceId, setInvoiceId] = useState<string>(firstInvoice?.id ?? '');
  const [lineId, setLineId] = useState<string>(firstLine?.id ?? '');
  const [resolution, setResolution] = useState<ClaimResolutionKind>('invoice_credit');
  const [surplusMode, setSurplusMode] = useState<ClaimSurplusMode>('cross_offset_with_clearing');
  const [amountInput, setAmountInput] = useState<string>(firstLine ? (firstLine.claimUnitCredit ?? firstLine.unitPrice).toFixed(2) : '');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState<string>(() => t('claim.defaultReason'));
  const [isOverrideExpired, setIsOverrideExpired] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  const { formProps, postButtonProps } = usePostingForm(handleConfirm);
  const targetInvoice = invoiceId ? invoices.find((inv) => inv.id === invoiceId) : undefined;
  const targetLine = targetInvoice && lineId ? targetInvoice.lines.find((line) => line.id === lineId) : undefined;

  function handleTargetChange(compoundKey: string) {
    if (!compoundKey) {
      setInvoiceId('');
      setLineId('');
      setAmountInput('');
      setIdempotencyKey(crypto.randomUUID());

      return;
    }

    const [nextInvId, nextLineId] = compoundKey.split('::');
    const inv = invoices.find((item) => item.id === nextInvId);
    const line = inv?.lines.find((item) => item.id === nextLineId);

    setInvoiceId(nextInvId ?? '');
    setLineId(nextLineId ?? '');
    setIdempotencyKey(crypto.randomUUID());

    if (line) {
      setAmountInput((line.claimUnitCredit ?? line.unitPrice).toFixed(2));
    }
  }

  function handleResolutionChange(value: string) {
    if (value === 'direct_swap' || value === 'invoice_credit' || value === 'partial_allowance') {
      setResolution(value);
      setIdempotencyKey(crypto.randomUUID());
    }
  }

  function handleSurplusModeChange(value: string) {
    if (value === 'cross_offset_with_clearing' || value === 'unit_customer_credit' || value === 'cash_refund') {
      setSurplusMode(value);
      setIdempotencyKey(crypto.randomUUID());
    }
  }

  function handleConfirm() {
    if (!targetInvoice || !targetLine || (targetLine.claimableQty ?? targetLine.qty) < 1) {
      return;
    }

    onSubmit({
      customerId,
      invoiceId: targetInvoice.id,
      invoiceLineId: targetLine.id,
      claimDate: today,
      qty: 1,
      resolution,
      approvedAmountMajor: resolution === 'direct_swap' ? undefined : amountInput.trim(),
      surplusMode,
      managerOverrideExpired: isOverrideExpired,
      reason, notes: notes.trim() || undefined,
      idempotencyKey,
    });
  }

  if (!firstInvoice || !firstLine) {
    return (
      <div className="space-y-3 py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
        <p>{t('claim.noInvoices')}</p>
        <p className="text-xs">{t('claim.noInvoicesHint')}</p>
      </div>
    );
  }

  const itemOptions = available.flatMap((inv) =>
    inv.lines.map((line) => ({
      value: `${inv.id}::${line.id}`,
      label: [inv.invoiceNumber, line.productName, line.serialNumber].filter(Boolean).join(' · '),
      description: formatDisplayCurrency(line.claimUnitCredit ?? line.unitPrice, currencyPrefix),
    }))
  );

  const resolutionOptions = [
    { value: 'invoice_credit', label: t('resolution.invoice_credit'), description: t('resolutionHint.invoice_credit') },
    { value: 'direct_swap', label: t('resolution.direct_swap'), description: t('resolutionHint.direct_swap') },
    { value: 'partial_allowance', label: t('resolution.partial_allowance'), description: t('resolutionHint.partial_allowance') },
  ];

  const surplusOptions = [
    { value: 'cross_offset_with_clearing', label: t('surplus.cross_offset_with_clearing') },
    { value: 'unit_customer_credit', label: t('surplus.unit_customer_credit') },
    { value: 'cash_refund', label: t('surplus.cash_refund') },
  ];

  return (
    <form {...formProps} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select
          searchable
          clearable
          label={t('claim.invoiceItem')}
          placeholder={t('claim.searchInvoiceItem')}
          value={targetInvoice && targetLine ? `${targetInvoice.id}::${targetLine.id}` : ''}
          options={itemOptions}
          onChange={handleTargetChange}
        />

        <Select
          label={t('claim.resolutionType')}
          value={resolution}
          options={resolutionOptions}
          onChange={handleResolutionChange}
        />

        {resolution !== 'direct_swap' && (
          <>
            <Input
              label={t('claim.approvedCredit', { currency: currencyPrefix })}
              type="number" required min="0.01" step="0.01" max={targetLine?.claimUnitCredit ?? targetLine?.unitPrice}
              isMono
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setIdempotencyKey(crypto.randomUUID());
              }}
            />
            <Select
              label={t('claim.lateOverCredit')}
              value={surplusMode}
              options={surplusOptions}
              onChange={handleSurplusModeChange}
            />
          </>
        )}
      </div>

      {targetLine && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-white/10 dark:bg-white/[4%]">
          <span className="text-zinc-600 dark:text-zinc-300">
            <Trans
              t={t}
              i18nKey="claim.lotInfo"
              values={{
                lot: targetLine.lotCode ?? t('claim.na'),
                claimUntil: targetLine.claimExpiresAt ? formatDisplayDate(targetLine.claimExpiresAt, dateFormat) : t('claim.noWarranty'),
                supplier: targetLine.lotSupplierWarrantyUntil ? formatDisplayDate(targetLine.lotSupplierWarrantyUntil, dateFormat) : t('claim.none'),
              }}
              components={{ bold: <strong /> }}
            />
          </span>
          <label className="inline-flex items-center gap-2 font-medium text-rose-700 dark:text-rose-400">
            <input
              type="checkbox"
              checked={isOverrideExpired}
              onChange={(e) => setIsOverrideExpired(e.target.checked)}
              className="size-5 rounded sm:size-4"
            />
            {t('claim.managerOverride')}
          </label>
        </div>
      )}

      <Input
        label={t('claim.defectNote')}
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t('claim.defectPlaceholder')}
      />

      <Input label={t('common:fields.notes')} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
        <Button {...postButtonProps} variant="danger" disabled={isSubmitting || !targetInvoice || !targetLine}>
          {isSubmitting ? t('common:states.posting') : t('claim.post')}
        </Button>
      </div>
    </form>
  );
}
