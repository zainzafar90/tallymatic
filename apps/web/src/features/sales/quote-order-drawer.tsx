import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SalesPipelineOverview } from './sales.api';

export interface QuoteOrderDrawerProps {
  data: SalesPipelineOverview;
  defaultDate: string;
  isSubmitting: boolean;
  onSubmit: (payload: Record<string, unknown>) => void;
}

export function QuoteOrderDrawer({ data, defaultDate, isSubmitting, onSubmit }: QuoteOrderDrawerProps) {
  const [docType, setDocType] = useState<'SQ' | 'SO'>('SQ');
  const [customerId, setCustomerId] = useState(data.customers[0]?.id ?? '');
  const [productId, setProductId] = useState(data.products[0]?.id ?? '');
  const [qty, setQty] = useState('2');
  const [itemDiscountPct, setItemDiscountPct] = useState('7');
  const [taxPct, setTaxPct] = useState('18');
  const [docDate, setDocDate] = useState(defaultDate);
  const [notes, setNotes] = useState('');

  const selectedCust = data.customers.find((c) => c.id === customerId);
  const selectedProd = data.products.find((p) => p.id === productId);

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    onSubmit({
      docType,
      customerId,
      docDate,
      dueDate: docDate,
      notes: notes || undefined,
      lines: [
        {
          productId,
          qty: Number(qty),
          unitPriceMajor: selectedProd ? selectedProd.salePrice : undefined,
          itemDiscountPct: Number(itemDiscountPct || 0),
          taxPct: Number(taxPct || 0),
        },
      ],
    });
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Document Type</label>
          <Select
            value={docType}
            onChange={(val) => setDocType(val === 'SO' ? 'SO' : 'SQ')}
            options={[
              { value: 'SQ', label: 'Sales Quotation (SQ)' },
              { value: 'SO', label: 'Sales Order (SO)' },
            ]}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Date</label>
          <Input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} required className="mt-1" />
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Customer</label>
        <Select
          value={customerId}
          onChange={setCustomerId}
          options={data.customers.map((c) => ({
            value: c.id,
            label: `${c.name}${c.discountPct > 0 ? ` (${c.discountPct}% cust disc)` : ''}`,
          }))}
        />
        {selectedCust && selectedCust.discountPct > 0 && (
          <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400">
            Customer discount ({selectedCust.discountPct}%) automatically overrides item discount; GST applies after discount.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Product</label>
          <Select
            value={productId}
            onChange={setProductId}
            options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Quantity</label>
          <Input type="number" step="0.01" min="0.01" value={qty} onChange={(e) => setQty(e.target.value)} required className="mt-1" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Item Discount %</label>
          <Input type="number" step="0.1" min="0" max="100" value={itemDiscountPct} onChange={(e) => setItemDiscountPct(e.target.value)} className="mt-1" />
        </div>
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">GST / Tax %</label>
          <Input type="number" step="0.1" min="0" max="100" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} className="mt-1" />
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Notes</label>
        <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional delivery terms or reference" className="mt-1" />
      </div>

      <Button type="submit" variant="primary" disabled={isSubmitting} className="w-full">
        {isSubmitting ? 'Saving...' : `Save ${docType}`}
      </Button>
    </form>
  );
}
