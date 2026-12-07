import { useState, type FormEvent } from 'react';
import type { PaymentMode, TrancheAllocationMode } from '@tallymatic/shared';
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
  { value: 'pro_rata', label: 'Split Proportionally (By Balance Owed)' },
  { value: 'priority_waterfall', label: 'By Division Priority Order' },
];

const WHT_PRESETS = [
  { value: '0', label: 'No Withholding Tax (0%)' },
  { value: '4.5', label: 'Goods — Filer (4.5%)' },
  { value: '5.5', label: 'Goods — Non-Filer (5.5%)' },
  { value: '9', label: 'Services — Filer (9%)' },
];

export function SupplierPaymentDrawer({ isOpen, data, initialSupplierId, onClose }: SupplierPaymentDrawerProps) {
  const openSuppliers = data.suppliers.filter((s) => s.balanceDue > 0);
  const defaultSupplier =
    (initialSupplierId ? data.suppliers.find((s) => s.id === initialSupplierId) : undefined) ??
    openSuppliers[0] ??
    data.suppliers[0];

  const [supplierId, setSupplierId] = useState(defaultSupplier?.id ?? '');
  const [paymentDate, setPaymentDate] = useState(data.today);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('bank_transfer');
  const [cashMajor, setCashMajor] = useState(
    defaultSupplier && defaultSupplier.balanceDue > 0 ? String(defaultSupplier.balanceDue) : ''
  );
  const [whtPreset, setWhtPreset] = useState('0');
  const [whtMajor, setWhtMajor] = useState('0');
  const [bankCode, setBankCode] = useState(data.bankAccounts[0]?.code ?? '');
  const [allocationMode, setAllocationMode] = useState<TrancheAllocationMode>('pro_rata');
  const [reference, setReference] = useState('');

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
      setWhtPreset('0');
      setWhtMajor('0');
    }
  }

  function handlePresetChange(rateStr: string) {
    setWhtPreset(rateStr);
    const rate = Number(rateStr) || 0;
    const gross = totalSettled > 0 ? totalSettled : (Number(cashMajor) || 0);

    if (rate > 0 && gross > 0) {
      const wht = Math.round(gross * rate) / 100;
      const netCash = Math.max(0, Math.round((gross - wht) * 100) / 100);

      setWhtMajor(String(wht));
      setCashMajor(String(netCash));
    } else if (rate === 0) {
      setCashMajor(String(gross || ''));
      setWhtMajor('0');
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      const res = await payMutation.mutateAsync({
        supplierId,
        paymentDate,
        amountMajor: cashMajor,
        whtMajor: whtMajor || '0',
        paymentMode,
        bankAccountCode: bankCode || undefined,
        allocationMode,
        reference: reference.trim() || undefined,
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
      title="Pay Supplier"
      subtitle="Record cash, bank transfer, or cheque payment with optional withholding tax."
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Combobox label="Supplier" value={supplierId} placeholder="Search supplier..." options={supplierOptions} onChange={handleSelectSupplier} />

        <div className="grid grid-cols-2 gap-3">
          <Input id="vp-date" type="date" label="Payment Date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} required />
          <Select
            label="Payment Method"
            value={paymentMode}
            options={[{ value: 'bank_transfer', label: 'Bank Transfer / IBFT' }, { value: 'cash', label: 'Cash' }, { value: 'cheque', label: 'Cheque' }]}
            onChange={(v) => setPaymentMode(v as PaymentMode)}
          />
        </div>

        <Select label="Withholding Tax Rate (Auto-Calc)" value={whtPreset} options={WHT_PRESETS} onChange={handlePresetChange} />

        <div className="grid grid-cols-2 gap-3">
          <Input id="vp-cash" label="Cash / Bank Payout" value={cashMajor} onChange={(e) => setCashMajor(e.target.value)} isMono required />
          <Input id="vp-wht" label="Tax Withheld" value={whtMajor} onChange={(e) => setWhtMajor(e.target.value)} isMono />
        </div>

        <div className="flex items-center justify-between rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-sm dark:border-white/10 dark:bg-white/5">
          <span className="text-zinc-600 dark:text-zinc-300">Payout + Tax Withheld = Total Settled</span>
          <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
            {formatCurrency(totalSettled, t.currencyPrefix)}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Select label="Pay From Account" value={bankCode} options={bankOptions} onChange={setBankCode} />
          <Select label="Division Allocation" value={allocationMode} options={MODE_OPTIONS} onChange={(v) => setAllocationMode(v as TrancheAllocationMode)} />
        </div>

        <Input id="vp-ref" label="Reference / Cheque # (Optional)" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. IBFT-88412" />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={payMutation.isPending || !supplierId}>
            {payMutation.isPending ? 'Posting...' : 'Post Payment'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
