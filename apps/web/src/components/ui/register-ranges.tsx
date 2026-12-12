import { useState, type FormEvent } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { validListRanges, type ListRanges } from '@tezaccount/shared';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useUrlParam } from '../../app/url-state';
import { Button } from './button';
import { Input } from './input';

interface Options {
  amount?: boolean;
  balance?: boolean | 'unallocated';
  documents?: boolean | 'numbers';
  resetPage: () => void;
}

export function useRegisterRanges({ amount, balance, documents, resetPage }: Options) {
  const [docNo, setDocNo] = useUrlParam('docNo', '');
  const [numberFrom, setNumberFrom] = useUrlParam('numberFrom', '');
  const [numberTo, setNumberTo] = useUrlParam('numberTo', '');
  const [minAmount, setMinAmount] = useUrlParam('minAmount', '');
  const [maxAmount, setMaxAmount] = useUrlParam('maxAmount', '');
  const [minBalance, setMinBalance] = useUrlParam('minBalance', '');
  const [maxBalance, setMaxBalance] = useUrlParam('maxBalance', '');
  const values: ListRanges = {
    docNo: documents === true && docNo || undefined,
    numberFrom: documents && numberFrom || undefined,
    numberTo: documents && numberTo || undefined,
    minAmount: amount && minAmount || undefined,
    maxAmount: amount && maxAmount || undefined,
    minBalance: balance && minBalance || undefined,
    maxBalance: balance && maxBalance || undefined,
  };

  function update(next: ListRanges) {
    setDocNo(next.docNo ?? '');
    setNumberFrom(next.numberFrom ?? '');
    setNumberTo(next.numberTo ?? '');
    setMinAmount(next.minAmount ?? '');
    setMaxAmount(next.maxAmount ?? '');
    setMinBalance(next.minBalance ?? '');
    setMaxBalance(next.maxBalance ?? '');
    resetPage();
  }

  const clear = () => update({});
  const controls = (documents || amount || balance) && <RangeControls documents={documents} values={values} amount={amount} balance={balance} onApply={update} />;

  return { params: validListRanges(values) ? values : {}, clear, controls };
}

interface RangeControlsProps extends Omit<Options, 'resetPage'> {
  values: ListRanges;
  onApply: (next: ListRanges) => void;
}

function RangeControls({ values, amount, balance, documents, onApply }: RangeControlsProps) {
  const { t } = useTranslation('common');
  const [invalid, setInvalid] = useState(false);
  const active = Object.values(values).filter(Boolean).length;

  function submit(event: FormEvent<HTMLFormElement>, close: () => void) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (name: keyof ListRanges) => String(data.get(name) ?? '').trim() || undefined;
    const next = {
      docNo: read('docNo'), numberFrom: read('numberFrom'), numberTo: read('numberTo'),
      minAmount: read('minAmount'), maxAmount: read('maxAmount'),
      minBalance: read('minBalance'), maxBalance: read('maxBalance'),
    };

    if (!validListRanges(next)) {
      setInvalid(true);

      return;
    }

    onApply(next);
    close();
  }

  return (
    <Popover>
      <PopoverButton
        className="inline-flex min-h-9 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-50 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
        onClick={() => setInvalid(!validListRanges(values))}
      >
        <SlidersHorizontal className="size-4" />{t(documents ? 'ranges.advanced' : 'ranges.title')}
        {active > 0 && <span className="rounded bg-emerald-700 px-1.5 text-xs text-white">{active}</span>}
      </PopoverButton>
      <PopoverPanel
        anchor={{ to: 'bottom end', gap: 6, padding: 12 }}
        className="z-[80] w-96 max-w-[calc(100vw-2rem)] rounded-xl bg-white shadow-xl ring-1 ring-zinc-950/10 dark:bg-zinc-900 dark:ring-white/15"
      >
        {({ close }) => (
          <form className="space-y-4 p-4" onSubmit={event => submit(event, close)}>
            {documents && (
              <div className="grid grid-cols-2 gap-3">
                <Input name="numberFrom" label={t('ranges.numberFrom')} defaultValue={values.numberFrom} maxLength={80} />
                <Input name="numberTo" label={t('ranges.numberTo')} defaultValue={values.numberTo} maxLength={80} />
              </div>
            )}
            {documents === true && (
              <Input name="docNo" label={t('ranges.docNo')} defaultValue={values.docNo} maxLength={120} />
            )}
            {amount && (
              <div className="grid grid-cols-2 gap-3">
                <Input name="minAmount" label={t('ranges.minAmount')} defaultValue={values.minAmount} inputMode="decimal" />
                <Input name="maxAmount" label={t('ranges.maxAmount')} defaultValue={values.maxAmount} inputMode="decimal" />
              </div>
            )}
            {balance && (
              <div className="grid grid-cols-2 gap-3">
                <Input name="minBalance" label={t(balance === 'unallocated' ? 'ranges.minUnallocated' : 'ranges.minBalance')} defaultValue={values.minBalance} inputMode="decimal" />
                <Input name="maxBalance" label={t(balance === 'unallocated' ? 'ranges.maxUnallocated' : 'ranges.maxBalance')} defaultValue={values.maxBalance} inputMode="decimal" />
              </div>
            )}
            {invalid && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('ranges.invalid')}</p>}
            <div className="flex items-center justify-between gap-3">
              <Button type="button" variant="outline" onClick={() => {
                onApply({});
                close();
              }}>{t('actions.clear')}</Button>
              <Button type="submit" variant="primary">{t('ranges.apply')}</Button>
            </div>
          </form>
        )}
      </PopoverPanel>
    </Popover>
  );
}
