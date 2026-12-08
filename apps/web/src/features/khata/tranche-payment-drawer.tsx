import { useMemo, useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { RecordTranchePayload } from './khata.api';
import type { InvoiceView, TrancheMode } from './khata.types';
import { previewMultiInvoiceTranche, previewTrancheSplit } from './tranche-preview';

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
  const { t } = useLocale();
  const [invoiceId, setInvoiceId] = useState<string>(openInvoices[0]?.id ?? '');
  const [amountInput, setAmountInput] = useState<string>(
    openInvoices[0] ? openInvoices[0].balanceDue.toFixed(2) : ''
  );
  const [mode, setMode] = useState<TrancheMode>('pro_rata');
  const [manualSplits, setManualSplits] = useState<Record<string, string>>({});
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  const isMultiInvoice = invoiceId === '';
  const targetInvoice = openInvoices.find((inv) => inv.id === invoiceId);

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

    if (nextId === '' && mode === 'manual') {
      setMode('pro_rata');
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
      description: formatCurrency(inv.balanceDue, t.currencyPrefix),
    })),
    { value: '', label: 'All Open Bills', description: 'FIFO' },
  ];

  const modeOptions = isMultiInvoice
    ? [
        { value: 'pro_rata', label: 'Split Proportionally', description: 'By balance owed' },
        { value: 'priority_waterfall', label: 'Priority Waterfall', description: '1-by-1' },
      ]
    : [
        { value: 'pro_rata', label: 'Split Proportionally', description: 'By balance owed' },
        { value: 'priority_waterfall', label: 'Priority Waterfall', description: '1-by-1' },
        { value: 'manual', label: 'Manual Split', description: 'Custom' },
      ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Badge color="emerald">Exact Paisa Math · Zero Leakage</Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select
          searchable
          id="tranche-invoice"
          label="Target Invoice"
          placeholder="Search invoice..."
          value={invoiceId}
          options={invoiceOptions}
          onChange={handleInvoiceChange}
        />

        <Input
          id="tranche-amount"
          label={`Cash Received (${t.currencyPrefix})`}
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
          label="Allocation Mode"
          value={mode}
          options={modeOptions}
          onChange={handleModeChange}
        />
      </div>

      {previewRows.length > 0 && (
        <div className="rounded-xl border border-zinc-950/10 bg-zinc-50 p-3.5 dark:border-white/10 dark:bg-white/[4%]">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Live Division Split Preview ({mode.replace('_', ' ')})
          </p>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {previewRows.map((row) => (
              <div
                key={row.unitId}
                className="rounded-lg border border-zinc-950/10 bg-white p-2.5 dark:border-white/10 dark:bg-zinc-900"
              >
                <p className="text-xs font-semibold text-zinc-950 dark:text-white">{row.unitName}</p>
                {mode === 'manual' && !isMultiInvoice ? (
                  <Input
                    type="number"
                    isMono
                    value={manualSplits[row.unitId] ?? '0'}
                    onChange={(e) => handleManualAmountChange(row.unitId, e.target.value)}
                    className="mt-1 px-2 py-1"
                  />
                ) : (
                  <p className="font-mono-num mt-0.5 text-base font-semibold text-emerald-600 dark:text-emerald-400">
                    +{formatCurrency(row.allocated, t.currencyPrefix)}
                  </p>
                )}
                <p className="font-mono-num mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Left: {formatCurrency(row.remainingAfter, t.currencyPrefix)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={isSubmitting || !amountInput.trim()} onClick={handleConfirm}>
          {isSubmitting ? 'Posting...' : 'Confirm & Post Receipt'}
        </Button>
      </div>
    </div>
  );
}
