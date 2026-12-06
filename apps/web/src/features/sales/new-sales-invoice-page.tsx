import { useRef, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InvoicePrintModal } from './invoice-print-modal';
import type { PrintTemplateKind } from './invoice-print-views';
import { NewInvoiceLinesCard, type InvoiceDraftLine } from './new-invoice-lines-card';
import { useCreateFullInvoiceMutation, useSalesRegister } from './sales-register.queries';

export interface NewSalesInvoicePageProps {
  onNavigate: (section: AppSection) => void;
}

export function NewSalesInvoicePage({ onNavigate }: NewSalesInvoicePageProps) {
  const { t } = useLocale();
  const regQuery = useSalesRegister();
  const smartQuery = useSmartSettings();
  const createMut = useCreateFullInvoiceMutation();

  const [customerId, setCustomerId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [salespersonId, setSalespersonId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceDraftLine[]>([
    { key: 'l-1', productId: '', lotId: '', businessUnitId: '', qty: '1', unitPrice: '', discountPct: '', taxRatePct: '0' },
  ]);
  const [postedInvoiceId, setPostedInvoiceId] = useState<string | null>(null);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (regQuery.isPending || !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading invoice workspace...</div>;
  }

  const data = regQuery.data;
  const activeCustomerId = customerId || data.customers[0]?.id || '';
  const customer = data.customers.find((c) => c.id === activeCustomerId);
  const prodById = new Map(data.products.map((p) => [p.id, p]));
  const defaultTpl = (smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;

  const estimatedTotal = lines.reduce((sum, line) => {
    const prod = prodById.get(line.productId);
    const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (prod?.salePrice ?? 0);
    const gross = (Number(line.qty) || 0) * rate;
    const net = gross * (1 - (Number(line.discountPct) || 0) / 100);

    return sum + Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
  }, 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validLines = lines.filter((l) => l.productId && Number(l.qty) > 0);

    if (!activeCustomerId || validLines.length === 0) {
      toast.error('Select a customer and at least one product line');

      return;
    }

    try {
      const res = await createMut.mutateAsync({
        customerId: activeCustomerId,
        invoiceDate,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        salespersonId: salespersonId || undefined,
        idempotencyKey: idemKeyRef.current,
        lines: validLines.map((l) => ({
          productId: l.productId,
          lotId: l.lotId || undefined,
          businessUnitId: l.businessUnitId || undefined,
          qty: Number(l.qty),
          unitPriceMajor: l.unitPrice.trim() ? l.unitPrice.trim() : undefined,
          discountPct: l.discountPct.trim() ? Number(l.discountPct) : undefined,
          taxRatePct: Number(l.taxRatePct) || 0,
        })),
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(`Posted Sales Invoice ${res.invoiceNumber}`);
      setPostedInvoiceId(res.invoiceId);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title="New Sales Invoice"
        subtitle="Leave Unit Price blank to auto-apply the customer's Wholesale Price List or standard sale rate."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('sales-invoices')}>
              <ArrowLeft className="size-3.5" /> All Invoices
            </Button>
            <Button type="submit" size="xs" variant="dark" disabled={createMut.isPending}>
              {createMut.isPending ? 'Posting...' : 'Approve & Post Invoice'}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="md:col-span-2">
          <Select
            label="Customer"
            value={activeCustomerId}
            options={data.customers.map((c) => ({ value: c.id, label: c.name, description: `${c.accountNumber} · Term ${c.termDays}d` }))}
            onChange={setCustomerId}
          />
          {customer && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              <Badge color="zinc">Open Balance: {formatCurrency(customer.openBalance, t.currencyPrefix)}</Badge>
              {customer.creditLimit > 0 && <Badge color="sky">Credit Limit: {formatCurrency(customer.creditLimit, t.currencyPrefix)}</Badge>}
            </div>
          )}
        </div>
        <Input type="date" label="Invoice Date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
        <Input label="Reference / PO #" placeholder="Optional" value={reference} onChange={(e) => setReference(e.target.value)} />
        {data.salespeople.length > 0 && (
          <Select
            label="Salesperson (Optional)"
            value={salespersonId}
            options={[{ value: '', label: 'None' }, ...data.salespeople.map((s) => ({ value: s.id, label: s.name }))]}
            onChange={setSalespersonId}
          />
        )}
        <div className="md:col-span-3">
          <Input label="Notes / Print Memo" placeholder="Optional counter note..." value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <NewInvoiceLinesCard
        lines={lines}
        products={data.products}
        businessUnits={data.businessUnits}
        currencyPrefix={t.currencyPrefix}
        estimatedTotal={estimatedTotal}
        onAddLine={() => setLines((p) => [...p, { key: `l-${Date.now()}-${p.length}`, productId: '', lotId: '', businessUnitId: '', qty: '1', unitPrice: '', discountPct: '', taxRatePct: '0' }])}
        onUpdateLine={(idx, patch) => setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveLine={(idx) => setLines((p) => p.filter((_, i) => i !== idx))}
      />

      <InvoicePrintModal
        invoiceId={postedInvoiceId}
        initialTemplate={defaultTpl}
        onClose={() => {
 setPostedInvoiceId(null); onNavigate('sales-invoices'); 
}}
      />
    </form>
  );
}
