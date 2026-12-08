import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { RecordTranchePayload } from './khata.api';
import type { InvoiceView, TrancheMode } from './khata.types';
import { previewMultiInvoiceTranche, previewTrancheSplit } from './tranche-preview';
import { TrancheSplitPreview } from './tranche-split-preview';

export interface TranchePaymentDrawerProps {
  customerId: string;
  openInvoices: InvoiceView[];
  today: string;
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (payload: RecordTranchePayload) => void;
}

export function TranchePaymentDrawer({
  customerId,
  openInvoices,
  today,
  isSubmitting,
  onCancel,
  onSubmit,
}: TranchePaymentDrawerProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const { currencyPrefix } = useLocale();
  const [invoiceId, setInvoiceId] = useState<string>(openInvoices[0]?.id ?? '');
  const [amountInput, setAmountInput] = useState<string>(
    openInvoices[0] ? openInvoices[0].balanceDue.toFixed(2) : ''
  );
  const [mode, setMode] = useState<TrancheMode>('pro_rata');
  const [manualSplits, setManualSplits] = useState<Record<string, string>>({});
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  const isMultiInvoice = invoiceId === '';
  const targetInvoice = openInvoices.find((inv) => inv.id === invoiceId);
  const totalOpenAmount = Math.round(openInvoices.reduce((acc, inv) => acc + inv.balanceDue, 0) * 100) / 100;

  const previewRows = useMemo(() => {
    const trimmed = amountInput.trim();

    if (!trimmed) {
      return [];
    }

    if (isMultiInvoice) {
      const safeMode = mode === 'manual' ? 'pro_rata' : mode;

      return previewMultiInvoiceTranche(openInvoices, trimmed, safeMode);
    }

    if (!targetInvoice) {
      return [];
    }

    return previewTrancheSplit(targetInvoice, trimmed, mode, manualSplits);
  }, [isMultiInvoice, openInvoices, targetInvoice, amountInput, mode, manualSplits]);

  function handleInvoiceChange(nextId: string) {
    setInvoiceId(nextId);
    setIdempotencyKey(crypto.randomUUID());

    if (nextId === '') {
      if (mode === 'manual') {
        setMode('pro_rata');
      }

      setAmountInput(totalOpenAmount > 0 ? totalOpenAmount.toFixed(2) : '');

      return;
    }

    const matched = openInvoices.find((inv) => inv.id === nextId);

    if (matched) {
      setAmountInput(matched.balanceDue.toFixed(2));
    }
  }

  function handleAmountChange(next: string) {
    setAmountInput(next);
    setIdempotencyKey(crypto.randomUUID());
  }

  function handleModeChange(value: string) {
    if (value === 'pro_rata' || value === 'priority_waterfall' || (value === 'manual' && !isMultiInvoice)) {
      setMode(value);
      setIdempotencyKey(crypto.randomUUID());
    }
  }

  function handleManualAmountChange(unitId: string, rawValue: string) {
    setManualSplits((prev) => ({ ...prev, [unitId]: rawValue }));
    setIdempotencyKey(crypto.randomUUID());
  }

  function handleConfirm() {
    onSubmit({
      customerId,
      invoiceId: invoiceId || undefined,
      paymentDate: today,
      amountMajor: amountInput.trim(),
      whtMajor: '0',
      paymentMode: 'cash',
      allocationMode: isMultiInvoice && mode === 'manual' ? 'pro_rata' : mode,
      manualSplits:
        mode === 'manual' && !isMultiInvoice
          ? Object.entries(manualSplits).map(([businessUnitId, value]) => ({
              businessUnitId,
              amountMajor: value.trim() || '0',
            }))
          : undefined,
      notes: `Recorded from Customer Ledger (${mode})`,
      idempotencyKey,
    });
  }

  const invoiceOptions = [
    ...openInvoices.map((inv) => ({
      value: inv.id,
      label: inv.invoiceNumber,
      description: formatDisplayCurrency(inv.balanceDue, currencyPrefix),
    })),
    {
      value: '',
      label: t('tranche.allOpenBills'),
      description: `${formatDisplayCurrency(totalOpenAmount, currencyPrefix)} · ${t('tranche.fifo')}`,
    },
  ];

  const modeOptions = isMultiInvoice
    ? [
        { value: 'pro_rata', label: t('allocation.pro_rata'), description: t('allocationHint.pro_rata') },
        { value: 'priority_waterfall', label: t('allocation.priority_waterfall'), description: t('allocationHint.priority_waterfall') },
      ]
    : [
        { value: 'pro_rata', label: t('allocation.pro_rata'), description: t('allocationHint.pro_rata') },
        { value: 'priority_waterfall', label: t('allocation.priority_waterfall'), description: t('allocationHint.priority_waterfall') },
        { value: 'manual', label: t('allocation.manual'), description: t('allocationHint.manual') },
      ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Badge color="emerald">{t('tranche.badge')}</Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select
          searchable
          id="tranche-invoice"
          label={t('tranche.targetInvoice')}
          placeholder={t('tranche.searchInvoice')}
          value={invoiceId}
          options={invoiceOptions}
          onChange={handleInvoiceChange}
        />

        <Input
          id="tranche-amount"
          label={t('tranche.cashReceived', { currency: currencyPrefix })}
          type="number"
          min="1"
          step="0.01"
          isMono
          value={amountInput}
          onChange={(e) => handleAmountChange(e.target.value)}
          className="font-semibold"
        />

        <Select
          id="tranche-mode"
          label={t('tranche.allocationMode')}
          value={mode}
          options={modeOptions}
          onChange={handleModeChange}
        />
      </div>

      {previewRows.length > 0 && (
        <TrancheSplitPreview
          rows={previewRows}
          mode={mode}
          isManualEntry={mode === 'manual' && !isMultiInvoice}
          manualSplits={manualSplits}
          onManualChange={handleManualAmountChange}
        />
      )}

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
        <Button variant="primary" disabled={isSubmitting || !amountInput.trim()} onClick={handleConfirm}>
          {isSubmitting ? t('common:states.posting') : t('tranche.confirm')}
        </Button>
      </div>
    </div>
  );
}
