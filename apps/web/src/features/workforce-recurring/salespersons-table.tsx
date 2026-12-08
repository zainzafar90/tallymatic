import { useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { WorkforceOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';
import { apiErrorMessage } from '../../app/api-error-message';

type EmployeeDto = WorkforceOverviewDto['employees'][number];

export interface SalespersonsTableProps {
  employees: EmployeeDto[];
}

export function SalespersonsTable({ employees }: SalespersonsTableProps) {
  const { t } = useTranslation(['workforce', 'common']);
  const { updateEmployee } = useWorkforceRecurringMutations();
  const [editing, setEditing] = useState<EmployeeDto | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [commissionPct, setCommissionPct] = useState('0');

  function openEdit(emp: EmployeeDto) {
    setEditing(emp);
    setName(emp.name);
    setPhone(emp.phone ?? '');
    setCommissionPct(String(emp.commissionRatePct));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();

    if (!editing) {
      return;
    }

    try {
      await updateEmployee.mutateAsync({
        id: editing.id,
        body: {
          name: name.trim(),
          phone: phone.trim() || null,
          commissionRatePct: Number(commissionPct) || 0,
        },
      });
      toast.success(t('salespersons.toast.updated', { name }));
      setEditing(null);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleToggle(emp: EmployeeDto) {
    const next = emp.status === 'active' ? 'inactive' : 'active';

    try {
      await updateEmployee.mutateAsync({ id: emp.id, body: { status: next } });
      toast.success(next === 'active' ? t('salespersons.toast.activated', { name: emp.name }) : t('salespersons.toast.archived', { name: emp.name }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
        {t('salespersons.title', { count: employees.length })}
      </h3>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2 text-start">{t('common:fields.code')}</th>
              <th className="px-3 py-2 text-start">{t('common:fields.name')}</th>
              <th className="px-3 py-2 text-start">{t('common:fields.phone')}</th>
              <th className="px-3 py-2 text-end">{t('salespersons.commissionPct')}</th>
              <th className="px-3 py-2 text-start">{t('common:fields.status')}</th>
              <th className="px-3 py-2 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {employees.length === 0 ? (
              <tr><td colSpan={6} className="px-3 py-5 text-center text-zinc-500">{t('salespersons.empty')}</td></tr>
            ) : (
              employees.map((emp) => (
                <tr key={emp.id}>
                  <td className="px-3 py-2 font-mono-num text-zinc-500">{emp.code}</td>
                  <td className="px-3 py-2 font-semibold">{emp.name}</td>
                  <td className="px-3 py-2 text-zinc-500">{emp.phone ?? '—'}</td>
                  <td className="px-3 py-2 text-end font-mono-num">{emp.commissionRatePct}%</td>
                  <td className="px-3 py-2"><StatusBadge status={emp.status} /></td>
                  <td className="px-3 py-2 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      <Button size="xs" variant="outline" onClick={() => openEdit(emp)}>
                        <Pencil className="size-3" /> {t('common:actions.edit')}
                      </Button>
                      <Button size="xs" variant="outline" disabled={updateEmployee.isPending} onClick={() => void handleToggle(emp)}>
                        {emp.status === 'active' ? t('salespersons.archive') : t('salespersons.activate')}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      <SheetDialog isOpen={editing !== null} onClose={() => setEditing(null)} title={t('salespersons.editTitle')} size="md">
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <Input label={t('common:fields.name')} value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label={t('common:fields.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Input label={t('drawer.commissionRate')} type="number" step="0.1" min="0" max="100" isMono value={commissionPct} onChange={(e) => setCommissionPct(e.target.value)} required />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>{t('common:actions.cancel')}</Button>
            <Button type="submit" disabled={updateEmployee.isPending}>{t('common:actions.saveChanges')}</Button>
          </div>
        </form>
      </SheetDialog>
    </div>
  );
}
