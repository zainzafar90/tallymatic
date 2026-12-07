import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { PurchasesOverviewDto } from './purchases.types';

export interface SupplierCreditDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  onClose: () => void;
}

export function SupplierCreditDrawer({ isOpen, data, onClose }: SupplierCreditDrawerProps) {
  const { t } = useLocale();
  const qc = useQueryClient();
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [billId, setBillId] = useState('');
  const [productId, setProductId] = useState(data.products[0]?.id ?? '');
  const [creditDate, setCreditDate] = useState(data.today);
  const [qty, setQty] = useState('1');
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  const supplierBills = data.bills.filter((b) => b.supplierId === supplierId && b.docType === 'VI' && b.status !== 'voided');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (submitting || !supplierId || !productId) {
      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ credit: { voucherNo: string } }>('/api/purchases/credits', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({
          supplierId,
          billId: billId || undefined,
          creditDate,
          productId,
          qty: Number(qty),
          taxRatePct: Number(taxRatePct) || 0,
          reason: reason.trim(),
        }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(qc);
      toast.success(`Posted Purchase Return ${res.credit.voucherNo}`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} size="md" title="Purchase Return / Supplier Credit" subtitle="Return stock to a supplier and reduce your payable balance automatically.">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Combobox
          label="Supplier"
          value={supplierId}
          options={data.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
          onChange={(id) => {
            setSupplierId(id);
            setBillId('');
          }}
        />
        <Select
          searchable
          label="Link to Supplier Bill (Optional)"
          placeholder="Search supplier bill..."
          value={billId}
          onChange={setBillId}
          options={[
            { value: '', label: 'General Return (Not Linked to a Bill)' },
            ...supplierBills.map((b) => ({ value: b.id, label: `${b.billNumber} · Balance ${formatCurrency(b.balanceDue, t.currencyPrefix)}` })),
          ]}
        />
        <Combobox
          label="Product Returned"
          value={productId}
          options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
          onChange={setProductId}
        />
        <div className="grid grid-cols-3 gap-3">
          <Input type="date" label="Return Date" value={creditDate} onChange={(e) => setCreditDate(e.target.value)} required />
          <Input type="number" min="0.01" step="any" label="Qty Returned" value={qty} onChange={(e) => setQty(e.target.value)} isMono required />
          <Input type="number" min="0" max="100" step="any" label="Tax %" value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} isMono />
        </div>
        <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged shipment returned to supplier" required />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="sm" variant="primary" disabled={submitting}>
            {submitting ? 'Posting...' : 'Post Purchase Return'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
