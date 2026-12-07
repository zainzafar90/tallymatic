import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useMastersOverview } from '../masters/masters.queries';
import type { RecurringOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';

const TEMPLATE_TYPES = [
  { value: 'EP', label: 'Recurring Expense Payment' },
  { value: 'ER', label: 'Recurring Other Receipt' },
  { value: 'SI', label: 'Recurring Sales Invoice' },
  { value: 'JN', label: 'Recurring Journal Entry' },
];

export function RecurringDrawer({ isOpen, data, onClose }: { isOpen: boolean; data: RecurringOverviewDto; onClose: () => void }) {
  const mastersQuery = useMastersOverview();
  const [templateType, setTemplateType] = useState<'EP' | 'ER' | 'SI' | 'JN'>('EP');
  const [name, setName] = useState('Monthly Shop Rent');
  const [pattern, setPattern] = useState('monthly');
  const [nextRunDate, setNextRunDate] = useState(data.today);
  const [amountMajor, setAmountMajor] = useState('45000');
  const [offsetCode, setOffsetCode] = useState(data.expenseAccounts[0]?.code ?? '710101');
  const [bankCode, setBankCode] = useState(data.bankAccounts[0]?.code ?? '230902');
  const [customerId, setCustomerId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [processAsDraft, setProcessAsDraft] = useState('false');
  const { createTemplate } = useWorkforceRecurringMutations();

  const customers = mastersQuery.data?.customers ?? [];
  const products = mastersQuery.data?.products ?? [];
  const activeCustomerId = customerId || customers[0]?.id || '';
  const activeProductId = productId || products[0]?.id || '';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      const payload =
        templateType === 'SI'
          ? { memo: name, customerId: activeCustomerId, invoiceLines: [{ productId: activeProductId, qty: Number(qty) || 1, taxRatePct: 0 }] }
          : { memo: name, offsetAccountCode: offsetCode, bankAccountCode: bankCode, amountMajor };

      await createTemplate.mutateAsync({
        templateType,
        name,
        processAsDraft: templateType === 'SI' ? false : processAsDraft === 'true',
        pattern,
        intervalCount: 1,
        nextRunDate,
        payload,
      });
      toast.success(`Scheduled recurring entry "${name}"`);
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} title="New Recurring Transaction" subtitle="Automatically post regular rent, retainers, receipts, or invoices on schedule.">
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        <Select label="Transaction Type" value={templateType} onChange={(v) => setTemplateType(v as 'EP' | 'ER' | 'SI' | 'JN')} options={TEMPLATE_TYPES} />
        <Input label="Template Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <div className="grid grid-cols-2 gap-3">
          <Select
            label="Frequency"
            value={pattern}
            onChange={setPattern}
            options={[
              { value: 'daily', label: 'Daily' },
              { value: 'weekly', label: 'Weekly' },
              { value: 'monthly', label: 'Monthly' },
              { value: 'ordinal', label: 'Nth Weekday (e.g. Last Friday)' },
              { value: 'yearly', label: 'Yearly' },
            ]}
          />
          <Input label="First / Next Run Date" type="date" value={nextRunDate} onChange={(e) => setNextRunDate(e.target.value)} required />
        </div>

        {templateType === 'SI' ? (
          <>
            <Select searchable label="Customer" placeholder="Search customer..." value={activeCustomerId} onChange={setCustomerId} options={customers.map((c) => ({ value: c.id, label: c.businessName }))} />
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <Select searchable label="Product / Service" placeholder="Search SKU or product..." value={activeProductId} onChange={setProductId} options={products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} />
              </div>
              <Input label="Qty" type="number" min="0.01" step="0.01" isMono value={qty} onChange={(e) => setQty(e.target.value)} required />
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Amount (PKR)" isMono value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
              <Select
                label="Posting Behavior"
                value={processAsDraft}
                onChange={setProcessAsDraft}
                options={[{ value: 'false', label: 'Auto-Post to Books' }, { value: 'true', label: 'Save as Draft' }]}
              />
            </div>
            <Select
              searchable
              label={templateType === 'ER' ? 'Income / Offset Account' : 'Expense / Offset Account'}
              placeholder="Search account..."
              value={offsetCode}
              onChange={setOffsetCode}
              options={data.expenseAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
            />
            <Select
              label={templateType === 'JN' ? 'Counter Account' : 'Bank / Cash Account'}
              value={bankCode}
              onChange={setBankCode}
              options={data.bankAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
            />
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={createTemplate.isPending}>Save Schedule</Button>
        </div>
      </form>
    </SheetDialog>
  );
}
