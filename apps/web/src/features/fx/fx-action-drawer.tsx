import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { FxOverviewDto } from './fx.api';
import { useFxMutations } from './fx.queries';

export type FxActionKind = 'rate' | 'revalue';

export interface FxActionDrawerProps {
  kind: FxActionKind | null;
  data: FxOverviewDto;
  onClose: () => void;
}

export function FxActionDrawer({ kind, data, onClose }: FxActionDrawerProps) {
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [rateToBase, setRateToBase] = useState('278.50');
  const [accountCode, setAccountCode] = useState(data.monetaryAccounts[0]?.code ?? '230902');
  const [foreignBalance, setForeignBalance] = useState('1000');
  const [notes, setNotes] = useState('');
  const { saveRate, runRevaluation } = useFxMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'rate') {
        await saveRate.mutateAsync({
          currencyCode,
          effectiveDate: data.today,
          rateToBase: Number(rateToBase),
          source: 'manual',
        });
        toast.success(`Saved ${currencyCode}/${data.baseCurrency} rate ${rateToBase}`);
      } else if (kind === 'revalue') {
        const res = await runRevaluation.mutateAsync({
          revaluationDate: data.today,
          accountCode,
          currencyCode,
          foreignBalanceMajor: foreignBalance,
          closingRate: Number(rateToBase),
          notes: notes || undefined,
        });

        toast.success(`Posted FX revaluation ${res.revaluation.voucherNo}`);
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
      title={kind === 'rate' ? 'Set Spot Exchange Rate' : 'Run Period-End FX Revaluation (FXR)'}
      subtitle={`148 ISO-4217 currencies · Base ${data.baseCurrency}`}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        <Select
          searchable
          label="Foreign Currency"
          placeholder="Search currency (USD, AED, SAR...)"
          value={currencyCode}
          onChange={setCurrencyCode}
          options={data.currencies
            .filter((c) => c.code !== data.baseCurrency)
            .map((c) => ({ value: c.code, label: `${c.code} — ${c.name} (${c.symbol})` }))}
        />

        {kind === 'revalue' && (
          <>
            <Select
              searchable
              label="Foreign Currency Account"
              placeholder="Search monetary account..."
              value={accountCode}
              onChange={setAccountCode}
              options={data.monetaryAccounts.map((a) => ({
                value: a.code,
                label: `${a.code} ${a.name} (Base: ${a.baseBalance.toLocaleString()})`,
              }))}
            />
            <Input
              label={`Foreign Balance (${currencyCode})`}
              isMono
              value={foreignBalance}
              onChange={(e) => setForeignBalance(e.target.value)}
              required
            />
          </>
        )}

        <Input
          label={`Rate (1 ${currencyCode} = ? ${data.baseCurrency})`}
          isMono
          type="number"
          step="0.0001"
          value={rateToBase}
          onChange={(e) => setRateToBase(e.target.value)}
          required
        />

        {kind === 'revalue' && (
          <Input label="Revaluation Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Month-end SBP closing rate" />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saveRate.isPending || runRevaluation.isPending}>
            {kind === 'rate' ? 'Save Spot Rate' : 'Post FXR Journal'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
