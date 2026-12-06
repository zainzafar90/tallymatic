import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { WorkforceOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';

export type WorkforceDrawerKind = 'employee' | 'target' | 'accrue';

export function WorkforceDrawer({
  kind,
  data,
  onClose,
}: {
  kind: WorkforceDrawerKind | null;
  data: WorkforceOverviewDto;
  onClose: () => void;
}) {
  const [code, setCode] = useState('EMP-01');
  const [name, setName] = useState('Bilal Ahmed');
  const [ratePct, setRatePct] = useState('3.5');
  const [employeeId, setEmployeeId] = useState(data.employees[0]?.id ?? '');
  const [targetMajor, setTargetMajor] = useState('500000');
  const [startDate, setStartDate] = useState(data.today.slice(0, 8) + '01');
  const [endDate, setEndDate] = useState(data.today);
  const { createEmployee, createTarget, accrueCommission } = useWorkforceRecurringMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      const targetEmp = employeeId || data.employees[0]?.id;

      if (kind === 'employee') {
        await createEmployee.mutateAsync({ code, name, commissionEligible: true, commissionRatePct: Number(ratePct) });
        toast.success(`Added salesperson ${name}`);
      } else if (kind === 'target') {
        await createTarget.mutateAsync({ employeeId: targetEmp, periodType: 'monthly', startDate, endDate, revenueTargetMajor: targetMajor, countTarget: 20 });
        toast.success('Created sales target');
      } else if (kind === 'accrue') {
        const res = await accrueCommission.mutateAsync({ employeeId: targetEmp, periodStart: startDate, periodEnd: endDate, accrualDate: data.today });

        toast.success(`Accrued commission ${res.payout.voucherNo}`);
      }

      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  let title = 'Accrue Sales Commission';

  if (kind === 'employee') {
    title = 'Add Salesperson / Employee';
  } else if (kind === 'target') {
    title = 'Set Sales Target';
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={title}
      subtitle="Tracks target attainment and posts balanced commission accrual journals"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'employee' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Employee Code" value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label="Commission Rate %" type="number" step="0.1" value={ratePct} onChange={(e) => setRatePct(e.target.value)} required />
            </div>
            <Input label="Full Name" value={name} onChange={(e) => setName(e.target.value)} required />
          </>
        ) : (
          <>
            <Select
              label="Salesperson"
              value={employeeId || data.employees[0]?.id || ''}
              onChange={setEmployeeId}
              options={data.employees.map((e) => ({ value: e.id, label: `${e.code} — ${e.name} (${e.commissionRatePct}%)` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Period Start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              <Input label="Period End" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
            {kind === 'target' && (
              <Input label="Revenue Target (PKR)" isMono value={targetMajor} onChange={(e) => setTargetMajor(e.target.value)} required />
            )}
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={createEmployee.isPending || createTarget.isPending || accrueCommission.isPending}>
            Save
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
