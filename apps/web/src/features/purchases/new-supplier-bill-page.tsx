import { useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useCreateSupplierBillMutation, usePurchasesOverview } from './purchases.queries';

export interface NewSupplierBillPageProps {
  onNavigate: NavigateFn;
}

interface ProdRow { key: string; productId: string; qty: string; unitCost: string; taxRatePct: string; lotCode: string; warrantyDays: string }
interface ExpRow { key: string; accountCode: string; description: string; amount: string; taxRatePct: string }

export function NewSupplierBillPage({ onNavigate }: NewSupplierBillPageProps) {
  const { t } = useLocale();
  const ovQuery = usePurchasesOverview();
  const createMut = useCreateSupplierBillMutation();

  const [supplierId, setSupplierId] = useState('');
  const [sourcePoId, setSourcePoId] = useState('');
  const [billDate, setBillDate] = useState(() => todayPktIsoDate());
  const [reference, setReference] = useState('');
  const [prodRows, setProdRows] = useState<ProdRow[]>([
    { key: 'p-1', productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90' },
  ]);
  const [expRows, setExpRows] = useState<ExpRow[]>([]);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (ovQuery.isPending || !ovQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading supplier bill workspace...</div>;
  }

  const data = ovQuery.data;
  const activeSupplierId = supplierId || data.suppliers[0]?.id || '';
  const expAccounts = data.expenseAccounts ?? [{ id: 'default', code: '710101', name: 'Shop Rent & Utilities' }];
  const openPos = data.purchaseOrders.filter(
    (po) => po.supplierId === activeSupplierId && (po.status === 'approved' || po.status === 'partially_fulfilled')
  );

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

    try {
      const res = await createMut.mutateAsync({
        supplierId: activeSupplierId,
        sourcePoId: sourcePoId || undefined,
        allowOverbilling: false,
        billDate,
        reference: reference.trim() || undefined,
        idempotencyKey: idemKeyRef.current,
        lines: validProds.map((r) => ({
          productId: r.productId,
          qty: Number(r.qty),
          unitCostMajor: r.unitCost,
          taxRatePct: Number(r.taxRatePct) || 0,
          lotCode: r.lotCode.trim() || undefined,
          supplierWarrantyDays: r.warrantyDays.trim() === '' ? undefined : Number(r.warrantyDays),
        })),
        expenseLines: validExps.map((r) => ({
          accountCode: r.accountCode,
          description: r.description.trim(),
          amountMajor: r.amount,
          taxRatePct: Number(r.taxRatePct) || 0,
        })),
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(`Posted Supplier Bill ${res.bill.billNumber}`);
      onNavigate('purchases');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title="New Supplier Bill"
        subtitle="Record inventory purchases (FIFO lots + supplier warranty) and direct expenses (freight, utilities, overhead) on one balanced bill."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('purchases')}>
              <ArrowLeft className="size-3.5" /> Supplier Bills
            </Button>
            <Button type="submit" size="xs" variant="dark" disabled={createMut.isPending}>
              {createMut.isPending ? 'Posting...' : 'Approve & Post Bill'}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-4 dark:border-white/10 dark:bg-zinc-900/60">
        <Select
          label="Supplier"
          value={activeSupplierId}
          options={data.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
          onChange={(id) => {
 setSupplierId(id); setSourcePoId(''); 
}}
        />
        <Select
          label="Linked Purchase Order"
          value={sourcePoId}
          options={[{ value: '', label: 'None (Direct Bill)' }, ...openPos.map((po) => ({ value: po.id, label: `${po.poNumber} · ${formatCurrency(po.total, t.currencyPrefix)}` }))]}
          onChange={setSourcePoId}
        />
        <Input type="date" label="Bill Date" value={billDate} onChange={(e) => setBillDate(e.target.value)} required />
        <Input label="Supplier Invoice #" placeholder="Optional ref" value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Products Details (Stock & FIFO Lots)</h3>
          <Button type="button" size="xs" variant="outline" onClick={() => setProdRows((p) => [...p, { key: `p-${Date.now()}`, productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90' }])}>
            <Plus className="size-3.5" /> Add Product
          </Button>
        </div>
        <div className="space-y-2.5">
          {prodRows.map((row, idx) => (
            <div key={row.key} className="grid grid-cols-1 gap-2 rounded-lg bg-zinc-50/70 p-3 md:grid-cols-12 dark:bg-white/[2%]">
              <div className="md:col-span-4">
                <Select
                  label="Product"
                  value={row.productId}
                  options={[{ value: '', label: 'Select stock item...' }, ...data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))]}
                  onChange={(pid) => {
                    const chosen = data.products.find((p) => p.id === pid);

                    setProdRows((prev) => prev.map((r, i) => (i === idx ? { ...r, productId: pid, unitCost: chosen ? String(chosen.purchaseCost) : r.unitCost } : r)));
                  }}
                />
              </div>
              <div className="md:col-span-1"><Input label="Qty" type="number" min={0.01} step="any" value={row.qty} onChange={(e) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))} isMono /></div>
              <div className="md:col-span-2"><Input label="Unit Cost" value={row.unitCost} onChange={(e) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, unitCost: e.target.value } : r)))} isMono /></div>
              <div className="md:col-span-2"><Input label="Batch / Lot" placeholder="Auto" value={row.lotCode} onChange={(e) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, lotCode: e.target.value } : r)))} isMono /></div>
              <div className="md:col-span-1"><Input label="Warr(d)" type="number" min={0} value={row.warrantyDays} onChange={(e) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, warrantyDays: e.target.value } : r)))} isMono /></div>
              <div className="md:col-span-1"><Input label="Tax%" type="number" min={0} max={100} value={row.taxRatePct} onChange={(e) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, taxRatePct: e.target.value } : r)))} isMono /></div>
              <div className="flex items-end justify-end md:col-span-1">
                <Button type="button" size="xs" variant="outline" onClick={() => setProdRows((p) => p.filter((_, i) => i !== idx))}><Trash2 className="size-3.5" /></Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Expenses Details (Freight, Utilities & Direct Overheads)</h3>
          <Button type="button" size="xs" variant="outline" onClick={() => setExpRows((p) => [...p, { key: `e-${Date.now()}`, accountCode: expAccounts[0]?.code ?? '710101', description: '', amount: '', taxRatePct: '0' }])}>
            <Plus className="size-3.5" /> Add Expense Line
          </Button>
        </div>
        {expRows.length === 0 ? (
          <p className="py-2 text-xs text-zinc-500">Optional — click Add Expense Line to post freight, rent, or overhead directly on this bill.</p>
        ) : (
          <div className="space-y-2.5">
            {expRows.map((row, idx) => (
              <div key={row.key} className="grid grid-cols-1 gap-2 rounded-lg bg-zinc-50/70 p-3 md:grid-cols-12 dark:bg-white/[2%]">
                <div className="md:col-span-4">
                  <Select
                    label="Expense Account"
                    value={row.accountCode}
                    options={expAccounts.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))}
                    onChange={(accountCode) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, accountCode } : r)))}
                  />
                </div>
                <div className="md:col-span-4"><Input label="Description" placeholder="e.g. Air Freight / Electricity" value={row.description} onChange={(e) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)))} /></div>
                <div className="md:col-span-2"><Input label="Amount" value={row.amount} onChange={(e) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)))} isMono /></div>
                <div className="md:col-span-1"><Input label="Tax%" type="number" min={0} max={100} value={row.taxRatePct} onChange={(e) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, taxRatePct: e.target.value } : r)))} isMono /></div>
                <div className="flex items-end justify-end md:col-span-1">
                  <Button type="button" size="xs" variant="outline" onClick={() => setExpRows((p) => p.filter((_, i) => i !== idx))}><Trash2 className="size-3.5" /></Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-zinc-950/10 pt-3 text-sm dark:border-white/10">
          <span className="text-xs text-zinc-500">Products: {formatCurrency(prodTotal, t.currencyPrefix)} · Expenses: {formatCurrency(expTotal, t.currencyPrefix)}</span>
          <span className="font-mono-num font-bold text-zinc-950 dark:text-white">Bill Total: {formatCurrency(prodTotal + expTotal, t.currencyPrefix)}</span>
        </div>
      </div>
    </form>
  );
}
