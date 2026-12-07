import { useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { WorkforceOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';

type EmployeeDto = WorkforceOverviewDto['employees'][number];

export interface SalespersonsTableProps {
  employees: EmployeeDto[];
}

export function SalespersonsTable({ employees }: SalespersonsTableProps) {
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
      toast.success(`Updated salesperson ${name}`);
      setEditing(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleToggle(emp: EmployeeDto) {
    const next = emp.status === 'active' ? 'inactive' : 'active';

    try {
      await updateEmployee.mutateAsync({ id: emp.id, body: { status: next } });
      toast.success(`${emp.name} marked ${next}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
        Salespersons &amp; Commission Rates ({employees.length})
      </h3>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2 text-start">Code</th>
              <th className="px-3 py-2 text-start">Name</th>
              <th className="px-3 py-2 text-start">Phone</th>
              <th className="px-3 py-2 text-end">Commission %</th>
              <th className="px-3 py-2 text-start">Status</th>
              <th className="px-3 py-2 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {employees.length === 0 ? (
              <tr><td colSpan={6} className="px-3 py-5 text-center text-zinc-500">No salespersons registered yet.</td></tr>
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
                        <Pencil className="size-3" /> Edit
                      </Button>
                      <Button size="xs" variant="outline" disabled={updateEmployee.isPending} onClick={() => void handleToggle(emp)}>
                        {emp.status === 'active' ? 'Archive' : 'Activate'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      <SheetDialog isOpen={editing !== null} onClose={() => setEditing(null)} title="Edit Salesperson" size="md">
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Input label="Commission Rate %" type="number" step="0.1" min="0" max="100" isMono value={commissionPct} onChange={(e) => setCommissionPct(e.target.value)} required />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" disabled={updateEmployee.isPending}>Save Changes</Button>
          </div>
        </form>
      </SheetDialog>
    </div>
  );
}
