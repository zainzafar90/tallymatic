import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { minorToDecimalString, minorToNumber } from '@tallymatic/shared';
import { apiErrorMessage } from '../../app/api-error-message';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { useKhataOverview } from './khata.queries';
import { classifyReceiveKey, focusNextField } from './receive-payment-keys';
import { ReceivePaymentMoreOptions } from './receive-payment-more-options';
import { buildReceivePlan, oldestFirst, parseMinorOrZero, resolveReceiptRoute, sumOpenMinor } from './receive-payment-plan';
import { isReceiveReady } from './receive-payment-ready';
import { buildReceiveRequest, type ReceiveFormValues } from './receive-payment-request';
import { createPostingSession } from './receive-payment-session';
import { ReceivePaymentSummary } from './receive-payment-summary';
import { useReceivePaymentMutation } from './receive-payment.queries';

export interface ReceivePaymentFormProps {
  partyId?: string;
  invoiceId?: string;
  onClose: () => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY: ReceiveFormValues = {
  customerId: '', amount: '', wht: '', method: 'cash', bankCode: '', chequeNo: '', chequeBank: '',
  chequeDate: '', notes: '', splitMode: 'pro_rata',
};

const toPartyOption = (c: SearchPartyHit) => ({ value: c.id, label: c.businessName, description: c.accountNumber, keywords: `${c.accountNumber} ${c.phone}` });

export function ReceivePaymentForm({ partyId, invoiceId, onClose }: ReceivePaymentFormProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const { currencyPrefix } = useLocale();
  const [values, setValues] = useState<ReceiveFormValues>({ ...EMPTY, customerId: partyId ?? '' });
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [keepAdvance, setKeepAdvance] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [session] = useState(() => createPostingSession());
  const prefilled = useRef(false);
  const safeId = UUID_RE.test(values.customerId) ? values.customerId : undefined;
  const khata = useKhataOverview(true, { limit: 1, slim: true, customerId: safeId });
  const banks = useActiveBankAccounts();
  const mutation = useReceivePaymentMutation();
  const today = khata.data?.today ?? '';
  const customer = safeId ? khata.data?.customers.find((c) => c.id === safeId) : undefined;
  const openInvoices = oldestFirst((customer?.invoices ?? []).filter((inv) => inv.balanceDue > 0));
  const bankAccounts = banks.data?.accounts ?? [];
  const activeBank = values.bankCode || bankAccounts[0]?.code || '';
  const activeChequeDate = values.chequeDate || today;
  const hasPicks = Object.values(picks).some((v) => parseMinorOrZero(v) > 0n);
  const totalMinor = parseMinorOrZero(values.amount) + parseMinorOrZero(values.wht);
  const plan = buildReceivePlan(openInvoices, totalMinor, values.splitMode, hasPicks ? picks : undefined);
  const route = resolveReceiptRoute(values.method, activeChequeDate, today);
  const effective = { ...values, bankCode: activeBank, chequeDate: activeChequeDate };
  const ready = isReceiveReady({ values: effective, plan, route, keepAdvance }) && today !== '' && !mutation.isPending;
  const unitCount = new Set(openInvoices.flatMap((inv) => inv.unitSlices.map((s) => s.businessUnitId))).size;

  useEffect(() => {
    const match = openInvoices.find((inv) => inv.id === invoiceId);

    if (!invoiceId || prefilled.current || !match) {
      return;
    }

    prefilled.current = true;
    setValues((v) => ({ ...v, amount: match.balanceDue.toFixed(2) }));
    setPicks({ [match.id]: match.balanceDue.toFixed(2) });
  }, [invoiceId, openInvoices]);

  function patch(next: Partial<ReceiveFormValues>) {
    setValues((v) => ({ ...v, ...next }));
    setKeepAdvance(false);
  }

  function selectCustomer(id: string) {
    setPicks({});
    patch({ customerId: id, amount: '' });
  }

  function fillFullBalance() {
    setPicks({});
    patch({ amount: minorToDecimalString(sumOpenMinor(openInvoices)) });
  }

  async function handlePost() {
    if (!ready) {
      return;
    }

    const request = buildReceiveRequest(effective, plan, today);

    try {
      const res = await session.run(JSON.stringify(request), (idempotencyKey) => mutation.mutateAsync({ request, idempotencyKey }));

      if (res) {
        toast.success(t(res.route === 'pdc' ? 'receive.chequeSaved' : 'toast.tranchePosted', { voucherNo: res.reference, chequeNo: res.reference }));
        onClose();
      }
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  function handlePick(id: string, value: string) {
    setPicks((p) => ({ ...p, [id]: value }));
    setKeepAdvance(false);
  }

  function retryLoad() {
    void khata.refetch();
    void banks.refetch();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    const action = classifyReceiveKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, defaultPrevented: e.defaultPrevented, targetTag: (e.target as HTMLElement).tagName });

    if (action === 'ignore') {
      return;
    }

    e.preventDefault();

    if (action === 'post') {
      void handlePost();

      return;
    }

    focusNextField(e.currentTarget, e.target as Element);
  }

  if (khata.isError || banks.isError) {
    return <QueryErrorState title={t('receive.loadFailed')} error={khata.error ?? banks.error} onRetry={retryLoad} />;
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} onKeyDown={handleKeyDown} className="space-y-4">
      <AsyncEntityCombobox<SearchPartyHit>
        label={t('common:fields.customer')} entityType="customers" value={values.customerId}
        fallbackOption={customer ? { value: customer.id, label: customer.businessName, description: customer.accountNumber } : undefined}
        placeholder={t('receive.customerPlaceholder')} mapOption={toPartyOption} onSelect={selectCustomer}
      />

      {customer && (
        <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
          {t('receive.balance', { amount: formatDisplayCurrency(customer.openReceivable, currencyPrefix) })}
        </p>
      )}

      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input label={t('receive.amount')} inputMode="decimal" isMono placeholder="0.00" value={values.amount} onChange={(e) => patch({ amount: e.target.value })} />
        </div>
        <Button type="button" variant="outline" disabled={openInvoices.length === 0} onClick={fillFullBalance}>
          {t('receive.fullBalance')}
          {openInvoices.length > 0 && <span className="font-mono-num ms-1.5 text-zinc-500">{formatDisplayCurrency(minorToNumber(sumOpenMinor(openInvoices)), '')}</span>}
        </Button>
      </div>

      <div className="flex items-center gap-2" role="group" aria-label={t('receive.into')}>
        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">{t('receive.into')}</span>
        <Button type="button" size="xs" variant={values.method === 'cash' ? 'dark' : 'outline'} aria-pressed={values.method === 'cash'} onClick={() => patch({ method: 'cash' })}>
          {t('receive.cash')}
        </Button>
        <Button type="button" size="xs" variant={values.method === 'cash' ? 'outline' : 'dark'} aria-pressed={values.method !== 'cash'} disabled={bankAccounts.length === 0} onClick={() => patch({ method: 'bank' })}>
          {t('receive.bank')}
        </Button>
      </div>

      <ReceivePaymentSummary
        plan={plan} isPdc={route === 'pdc'} chequeDate={activeChequeDate} hasPicks={hasPicks}
        keepAdvance={keepAdvance} onKeepAdvance={setKeepAdvance}
      />

      <Button type="button" size="xs" variant="ghost" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)}>
        {moreOpen ? t('receive.fewerOptions') : t('receive.moreOptions')}
      </Button>

      {moreOpen && (
        <ReceivePaymentMoreOptions
          values={values} activeBankCode={activeBank} activeChequeDate={activeChequeDate} bankAccounts={bankAccounts}
          openInvoices={openInvoices} picks={picks} showSplit={unitCount > 1} onPatch={patch}
          onPick={handlePick}
        />
      )}

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
        <Button type="button" variant="primary" disabled={!ready} onClick={() => void handlePost()}>
          {mutation.isPending ? t('common:states.posting') : t('receive.submit')}
        </Button>
      </div>
    </form>
  );
}
