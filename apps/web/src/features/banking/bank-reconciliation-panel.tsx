import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { reconciliationAmounts, reconciliationMoney } from './reconciliation-amounts';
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
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const [statementDate, setStatementDate] = useState(today);
  const [statementBalance, setStatementBalance] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const recQuery = useBankReconciliation(bankId || null, statementDate);
  const { saveReconciliation } = useBankingMutations();
  const ws = recQuery.data;
  const activeCurrencyPrefix =
    ws?.account.currencyCode && ws.account.currencyCode !== 'PKR' ? `${ws.account.currencyCode} ` : currencyPrefix;

  const selectedSet = new Set(selectedIds);
  const lines = (ws?.unreconciledLines ?? []).filter(line => (!from || from <= line.entryDate) && (!through || line.entryDate <= through));
  const selected = lines.filter(line => selectedSet.has(line.id));
  const selectedIn = selected.reduce((total, line) => total + BigInt(line.moneyInMinor), 0n);
  const selectedOut = selected.reduce((total, line) => total + BigInt(line.moneyOutMinor), 0n);
  const digits = ws?.minorDigits ?? 2;
  const { cleared, balance, difference } = reconciliationAmounts(ws?.priorReconciledMinor ?? '0', selected, statementBalance, digits);
  const canSave = ws && !recQuery.isFetching && !saveReconciliation.isPending && balance !== null
    && selected.length > 0 && selected.length === selectedIds.length;

  function resetSelection() {
    setFrom('');
    setThrough('');
    setSelectedIds([]);
    setStatementBalance('');
  }

  function toggleLine(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    const allIds = lines.map((l) => l.id);

    setSelectedIds((prev) => (prev.length === allIds.length ? [] : allIds));
  }

  const { formProps, postButtonProps } = usePostingForm(() => handleSave());

  async function handleSave() {
    if (!canSave) {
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
      resetSelection();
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
            resetSelection();
          }}
        />
        <Input id="rec-date" type="date" label={t('banking:reconcile.statementDate')} value={statementDate} onChange={e => {
          setStatementDate(e.target.value);
          resetSelection();
        }} required />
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
          <Button {...postButtonProps} className="w-full" disabled={!canSave}>
            <CheckCircle2 className="size-4" />
            <span>{saveReconciliation.isPending ? t('common:states.saving') : t('banking:reconcile.save')}</span>
          </Button>
        </div>
      </form>

      {ws && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: t('banking:reconcile.bookBalance'), val: BigInt(ws.bookMinor), cls: 'text-zinc-950 dark:text-white' },
              { label: t('banking:reconcile.clearedBalance'), val: cleared, cls: 'text-emerald-600 dark:text-emerald-400' },
              { label: t('banking:reconcile.statementBalance'), val: balance, cls: 'text-zinc-950 dark:text-white' },
              { label: t('banking:reconcile.difference'), val: difference, cls: difference === 0n ? 'text-emerald-600' : 'text-amber-600' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-zinc-950/10 bg-white p-3 dark:border-white/10 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">{k.label}</p>
                <p className={`mt-1 font-mono-num text-base font-bold ${k.cls}`}>{reconciliationMoney(k.val, activeCurrencyPrefix, digits)}</p>
              </div>
            ))}
          </div>

          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Input type="date" label={t('banking:reconcile.from')} value={from} max={through || statementDate} onChange={e => {
              setFrom(e.target.value);
              setSelectedIds([]);
            }} />
            <Input type="date" label={t('banking:reconcile.to')} value={through} min={from} max={statementDate} onChange={e => {
              setThrough(e.target.value);
              setSelectedIds([]);
            }} />
            <p className="text-sm">{t('banking:reconcile.selectedIn')} <b className="font-mono-num">{reconciliationMoney(selectedIn, activeCurrencyPrefix, digits)}</b></p>
            <p className="text-sm">{t('banking:reconcile.selectedOut')} <b className="font-mono-num">{reconciliationMoney(selectedOut, activeCurrencyPrefix, digits)}</b></p>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-300">{t('banking:reconcile.rangeHelp', { count: selected.length })}</p>
          <BankReconciliationTable
            digits={digits} lines={lines} filtered={Boolean(from || through)}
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
                      <p className="text-zinc-500">{t('banking:reconcile.historyRow', { count: h.matchedCount, balance: reconciliationMoney(BigInt(h.statementMinor), activeCurrencyPrefix, digits) })}</p>
                    </div>
                    <Badge color={h.differenceMinor === '0' ? 'emerald' : 'amber'}>
                      {h.differenceMinor === '0' ? t('banking:reconcile.balanced') : t('banking:reconcile.diff', { amount: reconciliationMoney(BigInt(h.differenceMinor), activeCurrencyPrefix, digits) })}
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
