import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { RecurringOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';

export function RecurringDrawer({
  isOpen,
  data,
  onClose,
}: {
  isOpen: boolean;
  data: RecurringOverviewDto;
  onClose: () => void;
}) {
  const [name, setName] = useState('Monthly Shop Rent');
  const [pattern, setPattern] = useState('monthly');
  const [nextRunDate, setNextRunDate] = useState(data.today);
  const [amountMajor, setAmountMajor] = useState('45000');
  const [offsetCode, setOffsetCode] = useState(data.expenseAccounts[0]?.code ?? '710101');
  const [bankCode, setBankCode] = useState(data.bankAccounts[0]?.code ?? '230902');
  const [processAsDraft, setProcessAsDraft] = useState('false');
  const { createTemplate } = useWorkforceRecurringMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      await createTemplate.mutateAsync({
        templateType: 'EP',
        name,
        processAsDraft: processAsDraft === 'true',
        pattern,
        intervalCount: 1,
        nextRunDate,
        payload: {
          memo: name,
          offsetAccountCode: offsetCode,
          bankAccountCode: bankCode,
          amountMajor,
        },
      });
      toast.success(`Scheduled recurring template "${name}"`);
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      onClose={onClose}
      title="New Recurring Voucher Template"
      subtitle="PostgreSQL transactional scheduler (pg-boss) + at-most-once execution guard"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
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
              { value: 'ordinal', label: 'Ordinal (e.g. Last Friday)' },
              { value: 'yearly', label: 'Yearly' },
            ]}
          />
          <Input label="First / Next Run Date" type="date" value={nextRunDate} onChange={(e) => setNextRunDate(e.target.value)} required />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Amount (PKR)" isMono value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
          <Select
            label="Execution Mode"
            value={processAsDraft}
            onChange={setProcessAsDraft}
            options={[
              { value: 'false', label: 'Auto-Post to Ledger' },
              { value: 'true', label: 'Create as Draft' },
            ]}
          />
        </div>
        <Select
          label="Expense Nominal"
          value={offsetCode}
          onChange={setOffsetCode}
          options={data.expenseAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
        />
        <Select
          label="Bank / Cash Account"
          value={bankCode}
          onChange={setBankCode}
          options={data.bankAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={createTemplate.isPending}>
            Save Template
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
