import { useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useAllocateReceiptAdvanceMutation, useOffsetSalesCreditMutation } from './sales-register.queries';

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
      toast.success(`Applied ${formatCurrency(res.allocation.appliedAmount, currencyPrefix)} to open invoices`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(target)}
      title={target ? `Apply Advance — ${target.voucherNo}` : 'Apply Receipt Advance'}
      subtitle={target ? `${target.customerName} · Unallocated advance: ${formatCurrency(target.unallocated, currencyPrefix)}` : undefined}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Input type="date" label="Allocation Date" value={allocationDate} onChange={(e) => setAllocationDate(e.target.value)} required />
        <Select
          label="Division Split Method"
          value={allocationMode}
          onChange={(v) => setAllocationMode(v as 'pro_rata' | 'priority_waterfall')}
          options={[
            { value: 'pro_rata', label: 'Split Proportionally (By Balance Owed)' },
            { value: 'priority_waterfall', label: 'By Division Priority Order' },
          ]}
        />
        <p className="text-xs text-zinc-500">
          Applies the remaining advance to this customer&apos;s oldest open invoices automatically.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={allocMut.isPending}>
            {allocMut.isPending ? 'Applying...' : 'Apply to Open Invoices'}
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
      toast.success(`Applied ${formatCurrency(res.offset.appliedAmount, currencyPrefix)} credit to invoice`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(target)}
      title={target ? `Apply Credit Note — ${target.creditNumber}` : 'Apply Credit Note'}
      subtitle={target ? `${target.customerName} · Available credit: ${formatCurrency(target.availableCredit, currencyPrefix)}` : undefined}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {openInvoices.length === 0 ? (
          <p className="text-xs text-zinc-500">This customer has no open unpaid invoices to apply credit against.</p>
        ) : (
          <>
            <Select
              searchable
              label="Target Open Invoice"
              placeholder="Search invoice..."
              value={activeInvoiceId}
              onChange={setTargetInvoiceId}
              options={openInvoices.map((inv) => ({
                value: inv.id,
                label: `${inv.invoiceNumber} — Balance ${formatCurrency(inv.balanceDue, currencyPrefix)}`,
              }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input type="date" label="Offset Date" value={offsetDate} onChange={(e) => setOffsetDate(e.target.value)} required />
              <Input label="Amount (Blank = Max)" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} placeholder="Auto max" isMono />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={offsetMut.isPending}>
                {offsetMut.isPending ? 'Applying...' : 'Apply Credit'}
              </Button>
            </div>
          </>
        )}
      </form>
    </SheetDialog>
  );
}
