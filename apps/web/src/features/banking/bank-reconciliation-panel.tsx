import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { BankReconciliationTable } from './bank-reconciliation-table';
import { useBankReconciliation, useBankingMutations } from './banking.queries';
import type { BankBalanceDto } from './banking.types';
import { apiErrorMessage } from '../../app/api-error-message';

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
  const { t } = useTranslation(['banking', 'common']);
  const [bankId, setBankId] = useState(initialBankId || '');
  const [statementDate, setStatementDate] = useState(today);
  const [statementBalance, setStatementBalance] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const recQuery = useBankReconciliation(bankId || null, statementDate);
  const { saveReconciliation } = useBankingMutations();
  const ws = recQuery.data;
  const activeCurrencyPrefix =
    ws?.account.currencyCode && ws.account.currencyCode !== 'PKR' ? `${ws.account.currencyCode} ` : currencyPrefix;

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

  const { formProps, postButtonProps } = usePostingForm(() => handleSave());

  async function handleSave() {
    if (!bankId || !statementBalance || selectedIds.length === 0) {
      toast.error(t('banking:reconcile.enterBalance'));

      return;
    }

    try {
      const res = await saveReconciliation.mutateAsync({
        bankAccountId: bankId,
        statementDate,
        statementBalanceMajor: statementBalance,
        reconciledLineIds: selectedIds,
      });

      toast.success(t('banking:reconcile.reconciled', { count: res.reconciliation.matchedCount }));
      setSelectedIds([]);
      setStatementBalance('');
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <form
        {...formProps}
        className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-950/10 bg-white p-4 sm:grid-cols-4 dark:border-white/10 dark:bg-zinc-900"
      >
        <Select
          label={t('banking:reconcile.bankAccount')}
          value={bankId}
          options={bankAccounts.map((b) => ({ value: b.id, label: b.name }))}
          onChange={(val) => {
            setBankId(val);
            setSelectedIds([]);
          }}
        />
        <Input id="rec-date" type="date" label={t('banking:reconcile.statementDate')} value={statementDate} onChange={(e) => setStatementDate(e.target.value)} required />
        <Input
          id="rec-bal"
          label={t('banking:reconcile.statementEnding')}
          value={statementBalance}
          onChange={(e) => setStatementBalance(e.target.value)}
          placeholder="0.00"
          isMono
          required
        />
        <div className="flex items-end">
          <Button {...postButtonProps} className="w-full" disabled={saveReconciliation.isPending || !bankId || selectedIds.length === 0}>
            <CheckCircle2 className="size-4" />
            <span>{saveReconciliation.isPending ? t('common:states.saving') : t('banking:reconcile.save')}</span>
          </Button>
        </div>
      </form>

      {ws && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: t('banking:reconcile.bookBalance'), val: ws.bookBalance, cls: 'text-zinc-950 dark:text-white' },
              { label: t('banking:reconcile.clearedBalance'), val: clearedBalance, cls: 'text-emerald-600 dark:text-emerald-400' },
              { label: t('banking:reconcile.statementBalance'), val: parsedStatement, cls: 'text-zinc-950 dark:text-white' },
              { label: t('banking:reconcile.difference'), val: difference, cls: Math.abs(difference) < 0.01 ? 'text-emerald-600' : 'text-amber-600' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-zinc-950/10 bg-white p-3 dark:border-white/10 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">{k.label}</p>
                <p className={`mt-1 font-mono-num text-base font-bold ${k.cls}`}>{formatDisplayCurrency(k.val, activeCurrencyPrefix)}</p>
              </div>
            ))}
          </div>

          <BankReconciliationTable
            lines={ws.unreconciledLines}
            selectedIds={selectedIds}
            statementDate={statementDate}
            currencyPrefix={activeCurrencyPrefix}
            onToggleLine={toggleLine}
            onToggleAll={toggleAll}
          />

          {ws.history.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{t('banking:reconcile.history')}</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ws.history.slice(0, 6).map((h) => (
                  <div key={h.id} className="flex items-center justify-between rounded-lg border border-zinc-950/10 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-zinc-900">
                    <div>
                      <p className="font-mono-num font-semibold text-zinc-900 dark:text-white"><DateText value={h.statementDate} /></p>
                      <p className="text-zinc-500">{t('banking:reconcile.historyRow', { count: h.matchedCount, balance: formatDisplayCurrency(h.statementBalance, activeCurrencyPrefix) })}</p>
                    </div>
                    <Badge color={Math.abs(h.difference) < 0.01 ? 'emerald' : 'amber'}>
                      {Math.abs(h.difference) < 0.01 ? t('banking:reconcile.balanced') : t('banking:reconcile.diff', { amount: h.difference })}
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
