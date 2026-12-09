import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { minorToDecimalString, toMinor } from '@tallymatic/shared';
import { apiErrorMessage } from '../../app/api-error-message';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { useKhataOverview } from './khata.queries';
import { classifyReceiveKey, focusNextField } from './receive-payment-keys';
import { ReceivePaymentAmount } from './receive-payment-amount';
import { ReceivePaymentMethod } from './receive-payment-method';
import { ReceivePaymentMoreOptions } from './receive-payment-more-options';
import {
  buildReceivePlan, describeFullBalance, oldestFirst, parseMinorOrZero, resolveReceiptRoute, resolveSplitMode, selectableBankAccounts, sumOpenMinor,
  type SplitMode,
} from './receive-payment-plan';
import { isReceiveReady } from './receive-payment-ready';
import { buildReceiveRequest, type ReceiveFormValues, type ReceiveRequest } from './receive-payment-request';
import { ReceivePaymentRetryNotice } from './receive-payment-retry-notice';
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
  const [splitChoice, setSplitChoice] = useState<SplitMode | undefined>();
  const [pending, setPending] = useState(false);
  const [session] = useState(() => createPostingSession<ReceiveRequest>());
  const prefilled = useRef(false);
  const safeId = UUID_RE.test(values.customerId) ? values.customerId : undefined;
  const khata = useKhataOverview(true, { limit: 1, slim: true, customerId: safeId });
  const bankQuery = useActiveBankAccounts();
  const mutation = useReceivePaymentMutation();
  const today = khata.data?.today ?? '';
  const customer = safeId ? khata.data?.customers.find((c) => c.id === safeId) : undefined;
  const openInvoices = oldestFirst((customer?.invoices ?? []).filter((inv) => inv.balanceDue > 0));
  const banks = selectableBankAccounts(bankQuery.data?.accounts ?? []);
  const splitMode = resolveSplitMode(khata.data?.org.trancheDefaultMode, splitChoice);
  const full = describeFullBalance(sumOpenMinor(openInvoices), customer ? toMinor(customer.openReceivable.toFixed(2)) : 0n);
  const activeChequeDate = values.chequeDate || today;
  const hasPicks = Object.values(picks).some((v) => parseMinorOrZero(v) > 0n);
  const totalMinor = parseMinorOrZero(values.amount) + parseMinorOrZero(values.wht);
  const plan = buildReceivePlan(openInvoices, totalMinor, splitMode ?? 'pro_rata', hasPicks ? picks : undefined);
  const route = resolveReceiptRoute(values.method, activeChequeDate, today);
  const pdcBlocked = route === 'pdc' && (hasPicks || parseMinorOrZero(values.wht) > 0n);
  const effective = { ...values, chequeDate: activeChequeDate, splitMode: splitMode ?? values.splitMode };
  const ready = isReceiveReady({ values: effective, plan, route, keepAdvance, hasPicks, splitKnown: splitMode !== undefined }) && today !== '' && !mutation.isPending;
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
    const merged = { ...values, ...next };

    if (next.splitMode) {
      setSplitChoice(next.splitMode);
    }

    setValues(merged);
    setKeepAdvance(false);
  }

  function selectCustomer(id: string) {
    setPicks({});
    patch({ customerId: id, amount: '' });
  }

  function fillFullBalance() {
    setPicks({});
    patch({ amount: minorToDecimalString(full.amountMinor) });
  }

  async function handlePost() {
    if (!ready && !pending) {
      return;
    }

    try {
      const res = await session.run(buildReceiveRequest(effective, plan, today), (request, idempotencyKey) => mutation.mutateAsync({ request, idempotencyKey }));

      if (res) {
        toast.success(t(res.route === 'pdc' ? 'receive.chequeSaved' : 'toast.tranchePosted', { voucherNo: res.reference, chequeNo: res.reference }));
        onClose();
      }
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setPending(session.hasPending());
    }
  }

  function startOver() {
    session.reset();
    setPending(false);
  }

  function handlePick(id: string, value: string) {
    setPicks((p) => ({ ...p, [id]: value }));
    setKeepAdvance(false);
  }

  function retryLoad() {
    void khata.refetch();
    void bankQuery.refetch();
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

  if (khata.isError || bankQuery.isError) {
    return <QueryErrorState title={t('receive.loadFailed')} error={khata.error ?? bankQuery.error} onRetry={retryLoad} />;
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} onKeyDown={handleKeyDown} className="space-y-4">
      <fieldset disabled={pending} className="space-y-4 border-0 p-0">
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

      <ReceivePaymentAmount
        amount={values.amount} fullMinor={full.amountMinor} creditMinor={full.creditMinor}
        onAmount={(amount) => patch({ amount })} onFull={fillFullBalance}
      />

      <ReceivePaymentMethod values={values} chequeDate={activeChequeDate} banks={banks} onPatch={patch} />

      <ReceivePaymentSummary
        plan={plan} isPdc={route === 'pdc'} chequeDate={activeChequeDate} hasPicks={hasPicks}
        keepAdvance={keepAdvance} onKeepAdvance={setKeepAdvance}
      />

      {pdcBlocked && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{t('receive.chequeRemoveExtras')}</p>}

      <Button type="button" size="xs" variant="ghost" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)}>
        {moreOpen ? t('receive.fewerOptions') : t('receive.moreOptions')}
      </Button>

      {moreOpen && (
        <ReceivePaymentMoreOptions
          values={effective} isPdc={route === 'pdc' && !pdcBlocked} openInvoices={openInvoices} picks={picks}
          showSplit={unitCount > 1} onPatch={patch} onPick={handlePick}
        />
      )}

      </fieldset>

      {pending && <ReceivePaymentRetryNotice onStartOver={startOver} />}

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
        <Button type="button" variant="primary" disabled={!ready && !pending} onClick={() => void handlePost()}>
          {mutation.isPending ? t('common:states.posting') : t('receive.submit')}
        </Button>
      </div>
    </form>
  );
}
