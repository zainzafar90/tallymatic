import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { ProjectsBudgetsOverviewDto } from './projects-budgets.api';
import { useProjectsBudgetsMutations } from './projects-budgets.queries';

export type ProjectBudgetDrawerKind = 'project' | 'budget';

export function ProjectBudgetDrawer({
  kind,
  data,
  onClose,
}: {
  kind: ProjectBudgetDrawerKind | null;
  data: ProjectsBudgetsOverviewDto;
  onClose: () => void;
}) {
  const yearNum = Number(data.today.slice(0, 4));
  const [code, setCode] = useState(`PRJ-${yearNum}-01`);
  const [name, setName] = useState('Hall Road Showroom Expansion');
  const [budgetMajor, setBudgetMajor] = useState('500000');
  const [budgetName, setBudgetName] = useState(`${data.currentFiscalYear} Annual Plan`);
  const [startDate, setStartDate] = useState(`${yearNum}-07-01`);
  const [endDate, setEndDate] = useState(`${yearNum + 1}-06-30`);
  const [accountCode, setAccountCode] = useState(data.pnlAccounts[0]?.code ?? '410101');
  const [lineBudgetMajor, setLineBudgetMajor] = useState('1200000');
  const { createProject, createBudget } = useProjectsBudgetsMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'project') {
        await createProject.mutateAsync({ code, name, budgetMajor, startDate: data.today });
        toast.success(`Created project ${code}`);
      } else if (kind === 'budget') {
        await createBudget.mutateAsync({
          name: budgetName,
          fiscalYear: data.currentFiscalYear,
          startDate,
          endDate,
          lines: [{ accountCode, annualBudgetMajor: lineBudgetMajor }],
        });
        toast.success(`Created budget ${budgetName}`);
      }

      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'project' ? 'New Tracked Project' : 'New Fiscal Budget'}
      subtitle="Live P&L tagging and budget vs actual variance tracking"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'project' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Project Code" value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label="Budget Cap (PKR)" isMono value={budgetMajor} onChange={(e) => setBudgetMajor(e.target.value)} required />
            </div>
            <Input label="Project Name" value={name} onChange={(e) => setName(e.target.value)} required />
          </>
        ) : (
          <>
            <Input label="Budget Name" value={budgetName} onChange={(e) => setBudgetName(e.target.value)} required />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Start Date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              <Input label="End Date" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
            <Select
              searchable
              label="Income or Expense Account"
              placeholder="Search account..."
              value={accountCode}
              onChange={setAccountCode}
              options={data.pnlAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name} (${a.category})` }))}
            />
            <Input label="Target Budget (PKR)" isMono value={lineBudgetMajor} onChange={(e) => setLineBudgetMajor(e.target.value)} required />
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={createProject.isPending || createBudget.isPending}>
            {kind === 'project' ? 'Create Project' : 'Save Budget'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
