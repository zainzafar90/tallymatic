import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { InlineReceiptPanel } from '../sales/inline-receipt-panel';
import { useCreateSupplierBillMutation, usePurchasesOverview } from './purchases.queries';
import type { PurchaseOrderDto } from './purchases.types';
import { SupplierBillLinesSection, type BillExpRow, type BillProdRow } from './supplier-bill-lines-section';

export interface NewSupplierBillPageProps {
  onNavigate: NavigateFn;
  initialPoId?: string;
}

function buildRowsFromPo(po: PurchaseOrderDto): BillProdRow[] {
  const openLines = po.lines.filter((l) => l.qtyOrdered > l.qtyBilled);
  const src = openLines.length > 0 ? openLines : po.lines;

  return src.map((l, idx) => ({
    key: `po-${po.id}-${idx}`,
    productId: l.productId,
    qty: String(Math.max(1, l.qtyOrdered - l.qtyBilled)),
    unitCost: String(l.unitCost),
    taxRatePct: '0',
    lotCode: '',
    warrantyDays: '90',
    shelfExpiryDate: '',
  }));
}

export function NewSupplierBillPage({ onNavigate, initialPoId }: NewSupplierBillPageProps) {
  const { t } = useLocale();
  const ovQuery = usePurchasesOverview();
  const createMut = useCreateSupplierBillMutation();

  const [supplierId, setSupplierId] = useState('');
  const [sourcePoId, setSourcePoId] = useState(initialPoId ?? '');
  const [allowOverbilling, setAllowOverbilling] = useState(false);
  const [billDate, setBillDate] = useState(() => todayPktIsoDate());
  const [dueDate, setDueDate] = useState('');
  const [reference, setReference] = useState('');
  const [prodRows, setProdRows] = useState<BillProdRow[]>([
    { key: 'p-1', productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', shelfExpiryDate: '' },
  ]);
  const [expRows, setExpRows] = useState<BillExpRow[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payBank, setPayBank] = useState('');
  const [payMode, setPayMode] = useState('bank_transfer');
  const poPrefilledRef = useRef(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    if (!initialPoId || poPrefilledRef.current || !ovQuery.data) {
      return;
    }

    const po = ovQuery.data.purchaseOrders.find((o) => o.id === initialPoId);

    if (po) {
      poPrefilledRef.current = true;
      setSupplierId(po.supplierId);
      setSourcePoId(po.id);
      setReference(po.poNumber);
      setProdRows(buildRowsFromPo(po));
    }
  }, [initialPoId, ovQuery.data]);

  if (ovQuery.isPending || !ovQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading supplier bill workspace...</div>;
  }

  const data = ovQuery.data;
  const activeSupplierId = supplierId || data.suppliers[0]?.id || '';
  const expAccounts = data.expenseAccounts ?? [{ id: 'default', code: '710101', name: 'Shop Rent & Utilities' }];
  const openPos = data.purchaseOrders.filter(
    (po) => po.supplierId === activeSupplierId && (po.status === 'approved' || po.status === 'partially_fulfilled')
  );

  function handleSelectPo(nextPoId: string) {
    setSourcePoId(nextPoId);
    const po = openPos.find((o) => o.id === nextPoId);

    if (po) {
      setProdRows(buildRowsFromPo(po));
      setReference((prev) => prev || po.poNumber);
    }
  }

  const prodTotal = prodRows.reduce((s, r) => {
    const net = (Number(r.qty) || 0) * (Number(r.unitCost) || 0);

    return s + net + net * ((Number(r.taxRatePct) || 0) / 100);
  }, 0);
  const expTotal = expRows.reduce((s, r) => {
    const net = Number(r.amount) || 0;

    return s + net + net * ((Number(r.taxRatePct) || 0) / 100);
  }, 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validProds = prodRows.filter((r) => r.productId && Number(r.qty) > 0 && Number(r.unitCost) > 0);
    const validExps = expRows.filter((r) => r.accountCode && r.description.trim() && Number(r.amount) > 0);

    if (!activeSupplierId || validProds.length + validExps.length === 0) {
      toast.error('Add at least one product or expense line');

      return;
    }

    const paidNow = payOpen && Number(payAmount) > 0 ? payAmount.trim() : '';

    try {
      const res = await createMut.mutateAsync({
        supplierId: activeSupplierId, sourcePoId: sourcePoId || undefined, allowOverbilling,
        billDate, dueDate: dueDate || undefined, reference: reference.trim() || undefined, idempotencyKey: idemKeyRef.current,
        inlinePayment: paidNow
          ? { amountMajor: paidNow, paymentMode: payMode as 'cash' | 'bank_transfer' | 'cheque', bankAccountCode: payBank || data.bankAccounts[0]?.code }
          : undefined,
        lines: validProds.map((r) => ({
          productId: r.productId, qty: Number(r.qty), unitCostMajor: r.unitCost,
          taxRatePct: Number(r.taxRatePct) || 0, lotCode: r.lotCode.trim() || undefined,
          shelfExpiryDate: r.shelfExpiryDate?.trim() || undefined,
          supplierWarrantyDays: r.warrantyDays.trim() === '' ? undefined : Number(r.warrantyDays),
        })),
        expenseLines: validExps.map((r) => ({
          accountCode: r.accountCode, description: r.description.trim(), amountMajor: r.amount, taxRatePct: Number(r.taxRatePct) || 0,
        })),
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(paidNow ? `Posted ${res.bill.billNumber} + Immediate Payment` : `Posted Supplier Bill ${res.bill.billNumber}`);
      onNavigate('purchases');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title="New Supplier Bill"
        subtitle="Record stock purchases (with batch warranty and expiry) and direct expenses on one balanced bill."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('purchases')}>
              <ArrowLeft className="size-3.5 rtl:rotate-180" /> Supplier Bills
            </Button>
            <Button type="submit" size="xs" variant="primary" disabled={createMut.isPending}>
              {createMut.isPending ? 'Posting...' : 'Approve & Post Bill'}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-5 dark:border-white/10 dark:bg-zinc-900/60">
        <Combobox
          label="Supplier"
          value={activeSupplierId}
          placeholder="Search supplier..."
          options={data.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
          onChange={(id) => {
            setSupplierId(id);
            setSourcePoId('');
          }}
        />
        <Select
          searchable
          label="Linked Purchase Order"
          placeholder="Search PO..."
          value={sourcePoId}
          options={[{ value: '', label: 'None (Direct Bill)' }, ...openPos.map((po) => ({ value: po.id, label: `${po.poNumber} · ${formatCurrency(po.total, t.currencyPrefix)}` }))]}
          onChange={handleSelectPo}
        />
        <Input type="date" label="Bill Date" value={billDate} onChange={(e) => setBillDate(e.target.value)} required />
        <Input type="date" label="Due Date (Optional)" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        <Input label="Supplier Invoice #" placeholder="Optional ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        {sourcePoId && (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-amber-700 md:col-span-5 dark:text-amber-300">
            <input type="checkbox" checked={allowOverbilling} onChange={(e) => setAllowOverbilling(e.target.checked)} className="size-4 accent-emerald-600" />
            <span>Allow billing more than ordered PO quantity (Manager approval required)</span>
          </label>
        )}
      </div>

      <SupplierBillLinesSection
        products={data.products} expAccounts={expAccounts} prodRows={prodRows} expRows={expRows}
        prodTotal={prodTotal} expTotal={expTotal} currencyPrefix={t.currencyPrefix}
        onAddProd={() => setProdRows((p) => [...p, { key: `p-${Date.now()}`, productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', shelfExpiryDate: '' }])}
        onUpdateProd={(idx, patch) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveProd={(idx) => setProdRows((p) => p.filter((_, i) => i !== idx))}
        onAddExp={() => setExpRows((p) => [...p, { key: `e-${Date.now()}`, accountCode: expAccounts[0]?.code ?? '710101', description: '', amount: '', taxRatePct: '0' }])}
        onUpdateExp={(idx, patch) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveExp={(idx) => setExpRows((p) => p.filter((_, i) => i !== idx))}
      />

      <InlineReceiptPanel
        isOpen={payOpen} onToggle={() => setPayOpen((v) => !v)} bankAccounts={data.bankAccounts}
        activeBank={payBank || data.bankAccounts[0]?.code || ''} mode={payMode} amount={payAmount}
        estimatedTotal={prodTotal + expTotal} currencyPrefix={t.currencyPrefix}
        title="Add Immediate Supplier Payment (Optional Cash / Bank Payout)" direction="pay"
        onChangeBank={setPayBank} onChangeMode={setPayMode} onChangeAmount={setPayAmount}
      />
    </form>
  );
}
