import { useMemo, useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { RecordTranchePayload } from './khata.api';
import type { InvoiceView, TrancheMode } from './khata.types';
import { previewTrancheSplit } from './tranche-preview';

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
  const [amountInput, setAmountInput] = useState<string>('7000');
  const [mode, setMode] = useState<TrancheMode>('pro_rata');
  const [manualSplits, setManualSplits] = useState<Record<string, number>>({});

  const targetInvoice = openInvoices.find((inv) => inv.id === invoiceId) ?? openInvoices[0];

  const previewRows = useMemo(() => {
    if (!targetInvoice) {
      return [];
    }
    const parsed = parseFloat(amountInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return [];
    }
    return previewTrancheSplit(targetInvoice, parsed, mode, manualSplits);
  }, [targetInvoice, amountInput, mode, manualSplits]);

  function handleModeChange(value: string) {
    if (value === 'pro_rata' || value === 'priority_waterfall' || value === 'manual') {
      setMode(value);
    }
  }

  function handleManualAmountChange(unitId: string, rawValue: string) {
    setManualSplits((prev) => ({ ...prev, [unitId]: parseFloat(rawValue) || 0 }));
  }

  function handleConfirm() {
    onSubmit({
      customerId,
      invoiceId: invoiceId || undefined,
      paymentDate: today,
      amountMajor: parseFloat(amountInput) || 0,
      whtMajor: 0,
      paymentMode: 'cash',
      bankAccountCode: '230901',
      allocationMode: mode,
      manualSplits:
        mode === 'manual'
          ? Object.entries(manualSplits).map(([businessUnitId, amountMajor]) => ({
              businessUnitId,
              amountMajor,
            }))
          : undefined,
      notes: `Recorded from Khata Counter (${mode})`,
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

  const modeOptions = [
    { value: 'pro_rata', label: 'Pro-Rata', description: 'Default' },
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
          id="tranche-invoice"
          label="Target Invoice"
          value={invoiceId}
          options={invoiceOptions}
          onChange={setInvoiceId}
        />

        <Input
          id="tranche-amount"
          label={`Cash Received (${t.currencyPrefix})`}
          type="number"
          min="1"
          step="0.01"
          isMono
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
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

      {targetInvoice && previewRows.length > 0 && (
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
                {mode === 'manual' ? (
                  <Input
                    type="number"
                    isMono
                    value={manualSplits[row.unitId] ?? 0}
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
        <Button variant="primary" disabled={isSubmitting} onClick={handleConfirm}>
          {isSubmitting ? 'Posting...' : 'Confirm & Post Tranche'}
        </Button>
      </div>
    </div>
  );
}
