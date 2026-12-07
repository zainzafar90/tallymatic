import { useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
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

export function WarrantyClaimDrawer({
  customerId,
  invoices,
  today,
  isSubmitting,
  onCancel,
  onSubmit,
}: WarrantyClaimDrawerProps) {
  const { t } = useLocale();
  const firstInvoice = invoices[0];
  const firstLine = firstInvoice?.lines[0];

  const [invoiceId, setInvoiceId] = useState<string>(firstInvoice?.id ?? '');
  const [lineId, setLineId] = useState<string>(firstLine?.id ?? '');
  const [resolution, setResolution] = useState<ClaimResolutionKind>('invoice_credit');
  const [surplusMode, setSurplusMode] = useState<ClaimSurplusMode>('cross_offset_with_clearing');
  const [amountInput, setAmountInput] = useState<string>(firstLine ? firstLine.unitPrice.toFixed(2) : '');
  const [reason, setReason] = useState<string>('Touch dead / defective display panel under warranty');
  const [isOverrideExpired, setIsOverrideExpired] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  const targetInvoice = invoices.find((inv) => inv.id === invoiceId) ?? firstInvoice;
  const targetLine = targetInvoice?.lines.find((line) => line.id === lineId) ?? targetInvoice?.lines[0];

  function handleTargetChange(compoundKey: string) {
    const [nextInvId, nextLineId] = compoundKey.split('::');
    const inv = invoices.find((item) => item.id === nextInvId);
    const line = inv?.lines.find((item) => item.id === nextLineId);

    setInvoiceId(nextInvId ?? '');
    setLineId(nextLineId ?? '');
    setIdempotencyKey(crypto.randomUUID());

    if (line) {
      setAmountInput(line.unitPrice.toFixed(2));
    }
  }

  function handleResolutionChange(value: string) {
    if (value === 'direct_swap' || value === 'invoice_credit' || value === 'partial_allowance') {
      setResolution(value);
      setIdempotencyKey(crypto.randomUUID());
    }
  }

  function handleSurplusModeChange(value: string) {
    if (
      value === 'cross_offset_with_clearing' ||
      value === 'unit_customer_credit' ||
      value === 'cash_refund'
    ) {
      setSurplusMode(value);
      setIdempotencyKey(crypto.randomUUID());
    }
  }

  function handleConfirm() {
    if (!targetInvoice || !targetLine) {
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
      reason,
      idempotencyKey,
    });
  }

  if (!targetInvoice || !targetLine) {
    return (
      <div className="space-y-3 py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
        <p>This customer has no billed invoices yet to log a warranty claim against.</p>
        <p className="text-xs">Select a customer with an existing invoice, or bill an item first.</p>
      </div>
    );
  }

  const itemOptions = invoices.flatMap((inv) =>
    inv.lines.map((line) => ({
      value: `${inv.id}::${line.id}`,
      label: `${inv.invoiceNumber} · ${line.productName}`,
      description: formatCurrency(line.unitPrice, t.currencyPrefix),
    }))
  );

  const resolutionOptions = [
    { value: 'invoice_credit', label: 'Invoice Credit', description: 'Deduct slice' },
    { value: 'direct_swap', label: 'Direct Swap', description: 'Stock → Quar.' },
    { value: 'partial_allowance', label: 'Partial Allowance', description: 'Credit' },
  ];

  const surplusOptions = [
    { value: 'cross_offset_with_clearing', label: 'Cross-Offset + Auto Clearing' },
    { value: 'unit_customer_credit', label: 'Keep as Unit Customer Credit' },
    { value: 'cash_refund', label: 'Refund Cash From Division' },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select
          searchable
          label="Invoice & Item"
          placeholder="Search invoice or item..."
          value={`${targetInvoice.id}::${targetLine.id}`}
          options={itemOptions}
          onChange={handleTargetChange}
        />

        <Select
          label="Resolution Type"
          value={resolution}
          options={resolutionOptions}
          onChange={handleResolutionChange}
        />

        {resolution !== 'direct_swap' && (
          <>
            <Input
              label={`Approved Credit (${t.currencyPrefix})`}
              type="number"
              isMono
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setIdempotencyKey(crypto.randomUUID());
              }}
            />
            <Select
              label="Late Over-Credit Rule"
              value={surplusMode}
              options={surplusOptions}
              onChange={handleSurplusModeChange}
            />
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-white/10 dark:bg-white/[4%]">
        <span className="text-zinc-600 dark:text-zinc-300">
          Lot: <strong>{targetLine.lotCode ?? 'N/A'}</strong> · Customer Claim Until:{' '}
          <strong>{targetLine.claimExpiresAt ?? 'NO WARRANTY'}</strong> · Supplier:{' '}
          <strong>{targetLine.lotSupplierWarrantyUntil ?? 'None'}</strong>
        </span>
        <label className="inline-flex items-center gap-2 font-medium text-rose-700 dark:text-rose-400">
          <input
            type="checkbox"
            checked={isOverrideExpired}
            onChange={(e) => setIsOverrideExpired(e.target.checked)}
            className="size-5 rounded sm:size-4"
          />
          Manager Override
        </label>
      </div>

      <Input
        label="Defect / Inspection Note"
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Describe defect or warranty inspection note..."
      />

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" disabled={isSubmitting} onClick={handleConfirm}>
          {isSubmitting ? 'Posting...' : 'Post Claim'}
        </Button>
      </div>
    </div>
  );
}
