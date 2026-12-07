import { useState, type FormEvent } from 'react';
import type { TrancheAllocationMode } from '@tallymatic/shared';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useRecordSupplierPaymentMutation } from './purchases.queries';
import type { PurchasesOverviewDto } from './purchases.types';

export interface SupplierPaymentDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  initialSupplierId?: string;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{ value: TrancheAllocationMode; label: string }> = [
  { value: 'pro_rata', label: 'Pro-Rata Across Units' },
  { value: 'priority_waterfall', label: 'Priority Waterfall' },
];

export function SupplierPaymentDrawer({ isOpen, data, initialSupplierId, onClose }: SupplierPaymentDrawerProps) {
  const openSuppliers = data.suppliers.filter((s) => s.balanceDue > 0);
  const defaultSupplier =
    (initialSupplierId ? data.suppliers.find((s) => s.id === initialSupplierId) : undefined) ??
    openSuppliers[0] ??
    data.suppliers[0];

  const [supplierId, setSupplierId] = useState(defaultSupplier?.id ?? '');
  const [cashMajor, setCashMajor] = useState(
    defaultSupplier && defaultSupplier.balanceDue > 0 ? String(defaultSupplier.balanceDue) : ''
  );
  const [whtMajor, setWhtMajor] = useState('0');
  const [bankCode, setBankCode] = useState(data.bankAccounts[0]?.code ?? '');
  const [allocationMode, setAllocationMode] = useState<TrancheAllocationMode>('pro_rata');

  const { t } = useLocale();
  const payMutation = useRecordSupplierPaymentMutation();

  const totalSettled = (Number(cashMajor) || 0) + (Number(whtMajor) || 0);
  const supplierOptions = data.suppliers.map((s) => ({
    value: s.id,
    label: s.businessName,
    description: formatCurrency(s.balanceDue, t.currencyPrefix),
    keywords: `${s.accountNumber} ${s.phone ?? ''}`,
  }));
  const bankOptions = data.bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }));

  function handleSelectSupplier(nextId: string) {
    setSupplierId(nextId);
    const chosen = data.suppliers.find((s) => s.id === nextId);

    if (chosen) {
      setCashMajor(chosen.balanceDue > 0 ? String(chosen.balanceDue) : '');
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      const res = await payMutation.mutateAsync({
        supplierId,
        paymentDate: data.today,
        amountMajor: cashMajor,
        whtMajor: whtMajor || '0',
        paymentMode: 'bank_transfer',
        bankAccountCode: bankCode || undefined,
        allocationMode,
      });

      toast.success(`Posted Supplier Payment ${res.payment.voucherNo}`);
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title="Pay Supplier (VP / VPW)"
      subtitle="Unified Cash + WHT settlement against open Supplier Bills or on-account advances"
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Combobox
          label="Supplier"
          value={supplierId}
          placeholder="Search supplier..."
          options={supplierOptions}
          onChange={handleSelectSupplier}
        />

        <div className="grid grid-cols-2 gap-3">
          <Input id="vp-cash" label="Cash / Bank Payout" value={cashMajor} onChange={(e) => setCashMajor(e.target.value)} isMono required />
          <Input id="vp-wht" label="WHT Withheld" value={whtMajor} onChange={(e) => setWhtMajor(e.target.value)} isMono />
        </div>

        <div className="flex items-center justify-between rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-sm dark:border-white/10 dark:bg-white/5">
          <span className="text-zinc-600 dark:text-zinc-300">Cash + WHT = Total Settled</span>
          <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
            {formatCurrency(totalSettled, t.currencyPrefix)}
          </span>
        </div>

        <Select label="Pay From Account" value={bankCode} options={bankOptions} onChange={setBankCode} />
        <Select label="Division Allocation" value={allocationMode} options={MODE_OPTIONS} onChange={(v) => setAllocationMode(v as TrancheAllocationMode)} />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={payMutation.isPending || !supplierId}>
            {payMutation.isPending ? 'Posting...' : 'Post Payment'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
