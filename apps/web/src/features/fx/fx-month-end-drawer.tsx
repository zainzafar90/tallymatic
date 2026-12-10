import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { addDaysIso } from '@tallymatic/accounting-core';
import { apiErrorMessage } from '../../app/api-error-message';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { FxOverviewDto } from './fx.api';
import { useFxExposures, useFxMutations } from './fx.queries';

export function FxMonthEndDrawer({
  isOpen,
  data,
  onClose,
}: {
  isOpen: boolean;
  data: FxOverviewDto;
  onClose: () => void;
}) {
  const { currencyPrefix } = useLocale();
  const [revaluationDate, setRevaluationDate] = useState(data.today);
  const [reversalDate, setReversalDate] = useState(() => addDaysIso(data.today, 1));
  const [rateOverrides, setRateOverrides] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const exposuresQuery = useFxExposures(revaluationDate, isOpen);
  const { runMonthEndRevaluation } = useFxMutations();
  const exposures = exposuresQuery.data?.exposures ?? [];
  const uniqueCurrencies = [...new Set(exposures.map((e) => e.currencyCode))];

  function latestSavedRateFor(ccy: string): string {
    const found = data.rates.find((r) => r.currencyCode === ccy);

    return found ? String(found.rateToBase) : '';
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    const closingRates: Record<string, string> = {};

    for (const ccy of uniqueCurrencies) {
      const val = (rateOverrides[ccy] ?? '').trim();

      if (val) {
        closingRates[ccy] = val;
      }
    }

    try {
      const res = await runMonthEndRevaluation.mutateAsync({
        revaluationDate,
        reversalDate,
        closingRates: Object.keys(closingRates).length > 0 ? closingRates : undefined,
        notes: notes.trim() || undefined,
      });

      toast.success(`Posted ${res.batch.count} unrealized FX revaluation(s) with auto-reversal on ${reversalDate}`);
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Month-End Auto-Reversing FX Revaluation"
      subtitle="Revalues open foreign banks, supplier payables, and utilized LCs to Unrealized FX Gain/Loss, auto-reversing next period."
      size="xl"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        <div className="grid grid-cols-2 gap-3">
          <Input
            type="date"
            label="Revaluation Date"
            value={revaluationDate}
            onChange={(e) => {
              setRevaluationDate(e.target.value);
              setReversalDate(addDaysIso(e.target.value, 1));
            }}
            required
          />
          <Input
            type="date"
            label="Auto-Reversal Date"
            value={reversalDate}
            onChange={(e) => setReversalDate(e.target.value)}
            required
          />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Open Foreign Monetary Exposures</p>
          {exposuresQuery.isPending && (
            <p className="text-xs text-zinc-500">Scanning open foreign bank, AP &amp; LC balances...</p>
          )}
          {!exposuresQuery.isPending && exposures.length === 0 && (
            <p className="rounded-lg border border-zinc-950/10 bg-zinc-50 p-3 text-xs text-zinc-500 dark:border-white/10 dark:bg-white/5">
              No open foreign-currency bank, AP, or LC exposures as of {revaluationDate}.
            </p>
          )}
          {!exposuresQuery.isPending && exposures.length > 0 && (
            <div className="divide-y divide-zinc-950/5 rounded-xl border border-zinc-950/10 text-xs dark:divide-white/5 dark:border-white/10">
              {exposures.map((exp) => {
                let badgeColor: 'emerald' | 'sky' | 'amber' = 'amber';
                let badgeLabel = 'AP';

                if (exp.kind === 'bank_account') {
                  badgeColor = 'emerald';
                  badgeLabel = 'Bank';
                } else if (exp.kind === 'lc_liability') {
                  badgeColor = 'sky';
                  badgeLabel = 'LC';
                }

                return (
                  <div key={`${exp.kind}-${exp.accountCode}-${exp.partyId ?? 'acct'}-${exp.currencyCode}`} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge color={badgeColor}>{badgeLabel}</Badge>
                        <span className="truncate font-semibold text-zinc-900 dark:text-white">
                          {exp.partyName ? `${exp.partyName} (${exp.accountCode})` : `${exp.accountCode} ${exp.accountName}`}
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 text-end font-mono-num">
                      <p className="font-semibold text-zinc-900 dark:text-white">
                        {formatDisplayCurrency(exp.foreignBalance, exp.currencyCode)}
                      </p>
                      <p className="text-[11px] text-zinc-500">Book {formatDisplayCurrency(exp.historicalBase, currencyPrefix)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {uniqueCurrencies.length > 0 && (
          <div className="grid grid-cols-2 gap-3">
            {uniqueCurrencies.map((ccy) => {
              const savedHint = latestSavedRateFor(ccy);

              return (
                <Input
                  key={ccy}
                  label={`Closing Rate Override (${ccy} → ${data.baseCurrency})`}
                  isMono
                  placeholder={savedHint ? `Auto as of ${revaluationDate} (latest ${savedHint})` : `Auto as of ${revaluationDate}`}
                  value={rateOverrides[ccy] ?? ''}
                  onChange={(e) => setRateOverrides((prev) => ({ ...prev, [ccy]: e.target.value }))}
                />
              );
            })}
          </div>
        )}

        <Input label="Notes" placeholder="Month-end closing revaluation" value={notes} onChange={(e) => setNotes(e.target.value)} />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={runMonthEndRevaluation.isPending || exposures.length === 0}>
            {runMonthEndRevaluation.isPending ? 'Posting...' : 'Post Month-End Revaluation'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
