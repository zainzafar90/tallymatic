import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { FxOverviewDto } from './fx.api';
import { useFxMutations } from './fx.queries';
import { apiErrorMessage } from '../../app/api-error-message';
import { isolateLtr } from '../../app/format-currency';
import { isSignedNonZeroForeignAmount } from './fx-signed-amount';

export type FxActionKind = 'rate' | 'revalue';

export interface FxActionDrawerProps {
  kind: FxActionKind | null;
  data: FxOverviewDto;
  onClose: () => void;
}

export function FxActionDrawer({ kind, data, onClose }: FxActionDrawerProps) {
  const { t } = useTranslation(['fx', 'common']);
  const [currencyCode, setCurrencyCode] = useState('');
  const [rateToBase, setRateToBase] = useState('');
  const [accountCode, setAccountCode] = useState('');
  const [foreignBalance, setForeignBalance] = useState('');
  const [notes, setNotes] = useState('');
  const { saveRate, runRevaluation } = useFxMutations();

  async function handlePost() {
    const missing = !currencyCode || !(Number(rateToBase) > 0) || (kind === 'revalue' && (!accountCode || !isSignedNonZeroForeignAmount(foreignBalance)));

    if (missing) {
      toast.error(t(kind === 'revalue' && !accountCode ? 'drawer.selectAccount' : 'drawer.validation'));

      return;
    }

    try {
      if (kind === 'rate') {
        await saveRate.mutateAsync({
          currencyCode,
          effectiveDate: data.today,
          rateToBase: Number(rateToBase),
          source: 'manual',
        });
        toast.success(t('drawer.rateSaved', { currency: currencyCode, base: data.baseCurrency, rate: rateToBase }));
      } else if (kind === 'revalue') {
        const res = await runRevaluation.mutateAsync({
          revaluationDate: data.today,
          accountCode,
          currencyCode,
          foreignBalanceMajor: foreignBalance,
          closingRate: Number(rateToBase),
          notes: notes || undefined,
        });

        toast.success(t('drawer.posted', { voucherNo: res.revaluation.voucherNo }));
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => void handlePost());

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'rate' ? t('drawer.rateTitle') : t('drawer.revalTitle')}
      subtitle={t('drawer.subtitle', { base: data.baseCurrency })}
    >
      <form className="space-y-4" {...formProps}>
        <Select
          searchable
          label={t('drawer.currency')}
          placeholder={t('drawer.currencySearch')}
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
              label={t('drawer.account')}
              placeholder={t('drawer.accountSearch')}
              value={accountCode}
              onChange={setAccountCode}
              options={data.monetaryAccounts.map((a) => ({
                value: a.code,
                label: t('drawer.accountOption', { code: a.code, name: a.name, balance: isolateLtr(a.baseBalance.toLocaleString()) }),
              }))}
            />
            <Input
              label={t('drawer.foreignBalance', { currency: currencyCode })}
              isMono
              value={foreignBalance}
              onChange={(e) => setForeignBalance(e.target.value)}
              required
            />
          </>
        )}

        <Input
          label={t('drawer.rateLabel', { currency: currencyCode, base: data.baseCurrency })}
          isMono
          type="number"
          step="0.0001"
          value={rateToBase}
          onChange={(e) => setRateToBase(e.target.value)}
          required
        />

        {kind === 'revalue' && (
          <Input label={t('drawer.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('drawer.notesPlaceholder')} />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button {...postButtonProps} disabled={saveRate.isPending || runRevaluation.isPending}>
            {kind === 'rate' ? t('drawer.saveRate') : t('drawer.postFxr')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
