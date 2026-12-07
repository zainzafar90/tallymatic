import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { TableContainer } from '../../components/ui/table-container';
import { useBankReconciliation, useBankingMutations } from './banking.queries';
import type { BankBalanceDto } from './banking.types';

export interface BankReconciliationPanelProps {
  bankAccounts: BankBalanceDto[];
  initialBankId?: string;
  today: string;
  currencyPrefix: string;
}

export function BankReconciliationPanel({
  bankAccounts,
  initialBankId,
  today,
  currencyPrefix,
}: BankReconciliationPanelProps) {
  const [bankId, setBankId] = useState(initialBankId || bankAccounts[0]?.id || '');
  const [statementDate, setStatementDate] = useState(today);
  const [statementBalance, setStatementBalance] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const recQuery = useBankReconciliation(bankId || null, statementDate);
  const { saveReconciliation } = useBankingMutations();
  const ws = recQuery.data;

  const selectedSet = new Set(selectedIds);
  const selectedNet = (ws?.unreconciledLines ?? [])
    .filter((l) => selectedSet.has(l.id))
    .reduce((sum, l) => sum + l.netAmount, 0);
  const clearedBalance = (ws?.priorReconciledBalance ?? 0) + selectedNet;
  const parsedStatement = Number(statementBalance || 0);
  const difference = Number((parsedStatement - clearedBalance).toFixed(2));

  function toggleLine(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    if (!ws) {
      return;
    }

    const allIds = ws.unreconciledLines.map((l) => l.id);

    setSelectedIds((prev) => (prev.length === allIds.length ? [] : allIds));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();

    if (!bankId || !statementBalance) {
      toast.error('Enter your closing bank statement balance');

      return;
    }

    try {
      const res = await saveReconciliation.mutateAsync({
        bankAccountId: bankId,
        statementDate,
        statementBalanceMajor: statementBalance,
        reconciledLineIds: selectedIds,
      });

      toast.success(`Reconciled ${res.reconciliation.matchedCount} entry(ies)`);
      setSelectedIds([]);
      setStatementBalance('');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => void handleSave(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-950/10 bg-white p-4 sm:grid-cols-4 dark:border-white/10 dark:bg-zinc-900"
      >
        <Select
          label="Bank / Cash Account"
          value={bankId}
          options={bankAccounts.map((b) => ({ value: b.id, label: b.name }))}
          onChange={(val) => {
            setBankId(val);
            setSelectedIds([]);
          }}
        />
        <Input id="rec-date" type="date" label="Statement Date" value={statementDate} onChange={(e) => setStatementDate(e.target.value)} required />
        <Input
          id="rec-bal"
          label="Bank Statement Ending Balance"
          value={statementBalance}
          onChange={(e) => setStatementBalance(e.target.value)}
          placeholder="0.00"
          isMono
          required
        />
        <div className="flex items-end">
          <Button type="submit" className="w-full" disabled={saveReconciliation.isPending || !bankId}>
            <CheckCircle2 className="size-4" />
            <span>{saveReconciliation.isPending ? 'Saving...' : 'Save Reconciliation'}</span>
          </Button>
        </div>
      </form>

      {ws && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'Book Balance', val: ws.bookBalance, cls: 'text-zinc-950 dark:text-white' },
              { label: 'Cleared Balance', val: clearedBalance, cls: 'text-emerald-600 dark:text-emerald-400' },
              { label: 'Statement Balance', val: parsedStatement, cls: 'text-zinc-950 dark:text-white' },
              { label: 'Difference', val: difference, cls: Math.abs(difference) < 0.01 ? 'text-emerald-600' : 'text-amber-600' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-zinc-950/10 bg-white p-3 dark:border-white/10 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">{k.label}</p>
                <p className={`mt-1 font-mono-num text-base font-bold ${k.cls}`}>{formatCurrency(k.val, currencyPrefix)}</p>
              </div>
            ))}
          </div>

          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={ws.unreconciledLines.length > 0 && selectedIds.length === ws.unreconciledLines.length}
                      onChange={toggleAll}
                      className="size-4 accent-emerald-600"
                    />
                  </th>
                  <th className="px-3 py-2.5 text-start">Date</th>
                  <th className="px-3 py-2.5 text-start">Type / Number</th>
                  <th className="px-3 py-2.5 text-start">Description</th>
                  <th className="px-3 py-2.5 text-end">Money In</th>
                  <th className="px-3 py-2.5 text-end">Money Out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {ws.unreconciledLines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                      All entries up to {statementDate} are already reconciled.
                    </td>
                  </tr>
                ) : (
                  ws.unreconciledLines.map((line) => (
                    <tr key={line.id} className="hover:bg-zinc-50 dark:hover:bg-white/5">
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={selectedSet.has(line.id)}
                          onChange={() => toggleLine(line.id)}
                          className="size-4 accent-emerald-600"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono-num text-zinc-500"><DateText value={line.entryDate} /></td>
                      <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">
                        {line.typeLabel} <span className="font-mono-num text-zinc-400">{line.voucherNo}</span>
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 text-zinc-600 dark:text-zinc-300">{line.description}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-emerald-600">
                        {line.moneyIn > 0 ? formatCurrency(line.moneyIn, currencyPrefix) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-rose-600">
                        {line.moneyOut > 0 ? formatCurrency(line.moneyOut, currencyPrefix) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableContainer>

          {ws.history.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Past Reconciliations</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ws.history.slice(0, 6).map((h) => (
                  <div key={h.id} className="flex items-center justify-between rounded-lg border border-zinc-950/10 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-zinc-900">
                    <div>
                      <p className="font-mono-num font-semibold text-zinc-900 dark:text-white"><DateText value={h.statementDate} /></p>
                      <p className="text-zinc-500">{h.matchedCount} matched · Stmt {formatCurrency(h.statementBalance, currencyPrefix)}</p>
                    </div>
                    <Badge color={Math.abs(h.difference) < 0.01 ? 'emerald' : 'amber'}>
                      {Math.abs(h.difference) < 0.01 ? 'Balanced' : `Diff ${h.difference}`}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
