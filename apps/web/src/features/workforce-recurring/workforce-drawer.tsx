import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { WorkforceOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';
import { apiErrorMessage } from '../../app/api-error-message';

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
  const { t } = useTranslation(['workforce', 'common']);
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
        toast.success(t('drawer.toast.employeeAdded', { name }));
      } else if (kind === 'target') {
        await createTarget.mutateAsync({ employeeId: targetEmp, periodType: 'monthly', startDate, endDate, revenueTargetMajor: targetMajor, countTarget: 20 });
        toast.success(t('drawer.toast.targetCreated'));
      } else if (kind === 'accrue') {
        const res = await accrueCommission.mutateAsync({ employeeId: targetEmp, periodStart: startDate, periodEnd: endDate, accrualDate: data.today });

        toast.success(t('drawer.toast.commissionAccrued', { voucherNo: res.payout.voucherNo }));
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  let title = t('drawer.titles.accrue');

  if (kind === 'employee') {
    title = t('drawer.titles.employee');
  } else if (kind === 'target') {
    title = t('drawer.titles.target');
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={title}
      subtitle={t('drawer.subtitle')}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'employee' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawer.employeeCode')} value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label={t('drawer.commissionRate')} type="number" step="0.1" value={ratePct} onChange={(e) => setRatePct(e.target.value)} required />
            </div>
            <Input label={t('drawer.fullName')} value={name} onChange={(e) => setName(e.target.value)} required />
          </>
        ) : (
          <>
            <Select
              label={t('drawer.salesperson')}
              value={employeeId || data.employees[0]?.id || ''}
              onChange={setEmployeeId}
              options={data.employees.map((e) => ({ value: e.id, label: `${e.code} — ${e.name} (${e.commissionRatePct}%)` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawer.periodStart')} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              <Input label={t('drawer.periodEnd')} type="date" min={startDate} max={kind === 'accrue' ? data.today : undefined} value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
            {kind === 'target' && (
              <Input label={t('drawer.revenueTarget')} isMono value={targetMajor} onChange={(e) => setTargetMajor(e.target.value)} required />
            )}
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={createEmployee.isPending || createTarget.isPending || accrueCommission.isPending}>
            {t('common:actions.save')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
