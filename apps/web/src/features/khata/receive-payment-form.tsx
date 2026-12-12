import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { classifyReceiveKey, focusNextField } from './receive-payment-keys';
import { ReceivePaymentAmount } from './receive-payment-amount';
import { ReceivePaymentMethod } from './receive-payment-method';
import { ReceivePaymentMoreOptions } from './receive-payment-more-options';
import { ReceivePaymentRetryNotice } from './receive-payment-retry-notice';
import { ReceivePaymentSummary } from './receive-payment-summary';
import { useReceivePayment } from './use-receive-payment';

export interface ReceivePaymentFormProps {
  partyId?: string;
  invoiceId?: string;
  onClose: () => void;
}

const toPartyOption = (c: SearchPartyHit) => ({
  value: c.id,
  label: c.businessName,
  description: c.accountNumber,
  keywords: `${c.accountNumber} ${c.phone}`,
});

export function ReceivePaymentForm({ partyId, invoiceId, onClose }: ReceivePaymentFormProps) {
  const { t } = useTranslation(['ledger', 'common', 'sales']);
  const { currencyPrefix } = useLocale();
  const state = useReceivePayment({ partyId, invoiceId, onClose });

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    const action = classifyReceiveKey({
      key: e.key,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      defaultPrevented: e.defaultPrevented,
      targetTag: (e.target as HTMLElement).tagName,
    });

    if (action === 'ignore') {
      return;
    }

    e.preventDefault();

    if (action === 'post') {
      void state.handlePost();

      return;
    }

    focusNextField(e.currentTarget, e.target as Element);
  }

  if (state.khata.isError || state.bankQuery.isError) {
    return (
      <QueryErrorState
        title={t('receive.loadFailed')}
        error={state.khata.error ?? state.bankQuery.error}
        onRetry={state.retryLoad}
      />
    );
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} onKeyDown={handleKeyDown} className="space-y-4">
      <DocumentDraftPanel
        state={state.drafts} payload={{ kind: 'receipt', values: state.effective, picks: state.picks }}
        disabled={state.pending || state.mutation.isPending || !state.today} onRestore={state.restore}
      />
      <fieldset disabled={state.pending || state.mutation.isPending} className="space-y-4 border-0 p-0">
        <AsyncEntityCombobox<SearchPartyHit>
          label={t('common:fields.customer')}
          entityType="customers"
          value={state.values.customerId}
          fallbackOption={
            state.customer
              ? { value: state.customer.id, label: state.customer.businessName, description: state.customer.accountNumber }
              : undefined
          }
          placeholder={t('receive.customerPlaceholder')}
          mapOption={toPartyOption}
          onSelect={state.selectCustomer}
        />

        {state.customer && (
          <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
            {t('receive.balance', { amount: formatDisplayCurrency(state.customer.openReceivable, currencyPrefix) })}
          </p>
        )}

        <ReceivePaymentAmount
          amount={state.values.amount}
          paymentDate={state.activePaymentDate}
          maxDate={state.today}
          showPaymentDate={state.route !== 'pdc'}
          fullMinor={state.full.amountMinor}
          creditMinor={state.full.creditMinor}
          onAmount={(amount) => state.patch({ amount })}
          onPaymentDate={state.changePaymentDate}
          onFull={state.fillFullBalance}
        />

        <ReceivePaymentMethod
          values={state.values}
          chequeDate={state.activeChequeDate}
          banks={state.banks}
          onPatch={state.patch}
        />

        <ReceivePaymentSummary
          plan={state.plan}
          isPdc={state.route === 'pdc'}
          chequeDate={state.activeChequeDate}
          hasPicks={state.hasPicks}
          keepAdvance={state.keepAdvance}
          onKeepAdvance={state.setKeepAdvance}
        />

        {(state.hasPicks || state.stalePicks) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {state.stalePicks && !state.khata.isFetching && <span role="alert">{t('sales:drafts.stalePicks')}</span>}
            <Button size="xs" onClick={state.clearPicks}>{t('sales:drafts.clearPicks')}</Button>
          </div>
        )}

        {state.pdcBlocked && (
          <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
            {t('receive.chequeRemoveExtras')}
          </p>
        )}

        <Button type="button" size="xs" variant="ghost" aria-expanded={state.moreOpen} onClick={() => state.setMoreOpen((open) => !open)}>
          {state.moreOpen ? t('receive.fewerOptions') : t('receive.moreOptions')}
        </Button>

        {state.moreOpen && (
          <ReceivePaymentMoreOptions
            values={state.effective}
            isPdc={state.route === 'pdc' && !state.pdcBlocked}
            openInvoices={state.openInvoices}
            picks={state.picks}
            showSplit={state.unitCount > 1}
            onPatch={state.patch}
            onPick={state.handlePick}
          />
        )}
      </fieldset>

      {state.pending && <ReceivePaymentRetryNotice onStartOver={state.startOver} />}

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
        <Button type="button" variant="primary" disabled={!state.ready && !state.pending} onClick={() => void state.handlePost()}>
          {state.mutation.isPending ? t('common:states.posting') : t('receive.submit')}
        </Button>
      </div>
    </form>
  );
}
