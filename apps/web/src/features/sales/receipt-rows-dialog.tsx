import { useMutation, useQueryClient } from '@tanstack/react-query';
import { formatMinor, postedReceiptRowsSchema, receiptRowsSchema, toMinor, type ReceiptRowsInput } from '@tezaccount/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '../../app/api-error-message';
import { todayPktIsoDate } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { selectableBankAccounts } from '../khata/receive-payment-plan';
import { createPostingSession } from '../khata/receive-payment-session';
import type { SearchPartyHit } from '../masters/masters-search.api';

function blankRow() {
  return { key: crypto.randomUUID(), customerId: '', name: '', amountMajor: '', bankAccountCode: '', reference: '' };
}

export function ReceiptRowsButton() {
  const { t } = useTranslation('sales');
  const [open, setOpen] = useState(false);
  const session = useSessionQuery().data;

  if (!hasSessionPermission(session, 'tranche_receipts', 'add')) {
    return null;
  }

  return (
    <>
      <Button size="xs" onClick={() => setOpen(true)}>{t('rows.title')}</Button>
      {open && <ReceiptRowsDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function ReceiptRowsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['sales', 'common']);
  const { currencyPrefix } = useLocale();
  const qc = useQueryClient();
  const banks = useActiveBankAccounts();
  const [session] = useState(() => createPostingSession<ReceiptRowsInput>());
  const [rows, setRows] = useState(() => [blankRow()]);
  const [paymentDate, setPaymentDate] = useState(todayPktIsoDate);
  const [allowAdvance, setAllowAdvance] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const post = useMutation({
    mutationFn: async ({ payload, key }: { payload: ReceiptRowsInput; key: string }) => {
      const result = await requestJson('/api/sales/tranches/batch', {
        method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload),
      });

      return postedReceiptRowsSchema.parse(result);
    },
    onSuccess: () => invalidateLedgerQueries(qc),
  });
  const options = [
    { value: '', label: t('rows.cash') },
    ...selectableBankAccounts(banks.data?.accounts ?? []).filter(bank => bank.allowPaymentReceipt)
      .map(bank => ({ value: bank.code, label: bank.name })),
  ];
  const input = receiptRowsSchema.safeParse({
    paymentDate, allowAdvance,
    rows: rows.map(({ customerId, amountMajor, bankAccountCode, reference }) => ({
      customerId, amountMajor, bankAccountCode: bankAccountCode || undefined, reference: reference.trim() || undefined,
    })),
  });
  const total = input.success ? input.data.rows.reduce((sum, row) => sum + toMinor(row.amountMajor), 0n) : null;
  const locked = post.isPending || unconfirmed;

  async function submit() {
    if (!input.success) {
      return;
    }

    try {
      await session.run(input.data, (payload, key) => post.mutateAsync({ payload, key }));
    } catch {
      setUnconfirmed(session.hasPending());
    }
  }

  function change(index: number, patch: Partial<ReturnType<typeof blankRow>>) {
    setRows(current => current.map((row, i) => index === i ? { ...row, ...patch } : row));
    post.reset();
  }

  function close() {
    if (!post.isPending) {
      onClose();
    }
  }

  if (post.data) {
    return (
      <SheetDialog isOpen title={t('rows.posted')} onClose={close}>
        <ol className="divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          {post.data.receipts.map(row => (
            <li key={row.receiptId} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{row.rowNo}. {rows[row.rowNo - 1]?.name}</span>
              <span className="font-mono-num">{row.voucherNo} · {formatMinor(BigInt(row.amountMinor), currencyPrefix)}</span>
              {row.advanceMinor !== '0' && <span>{t('receipts.advance')} {formatMinor(BigInt(row.advanceMinor), currencyPrefix)}</span>}
            </li>
          ))}
        </ol>
        <Button size="sm" onClick={close}>{t('common:actions.close')}</Button>
      </SheetDialog>
    );
  }

  return (
    <SheetDialog isOpen title={t('rows.title')} subtitle={t('rows.description')} size="2xl" onClose={close}>
      <fieldset disabled={locked} className="min-w-0 space-y-3">
        <div className="max-w-52">
          <Input label={t('common:fields.date')} type="date" value={paymentDate} max={todayPktIsoDate()} onChange={e => setPaymentDate(e.target.value)} />
        </div>
        {rows.map((row, i) => (
          <div key={row.key} className="grid min-w-0 items-end gap-2 rounded-xl border border-zinc-950/10 p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1.5fr_1fr_auto] dark:border-white/10">
            <AsyncEntityCombobox<SearchPartyHit> label={t('common:fields.customer')} entityType="customers"
              value={row.customerId} placeholder={t('header.customerPlaceholder')} disabled={locked}
              mapOption={customer => ({ value: customer.id, label: customer.businessName, description: customer.accountNumber })}
              onSelect={(customerId, customer) => change(i, { customerId, name: customer?.businessName ?? '' })} />
            <Input label={t('common:fields.amount')} value={row.amountMajor} inputMode="decimal" maxLength={15}
              onChange={e => change(i, { amountMajor: e.target.value })} />
            <Select label={t('common:fields.account')} options={options} value={row.bankAccountCode} disabled={locked}
              onChange={bankAccountCode => change(i, { bankAccountCode })} />
            <Input label={t('rows.reference')} maxLength={120} value={row.reference} onChange={e => change(i, { reference: e.target.value })} />
            <Button size="sm" variant="dangerOutline" disabled={rows.length === 1}
              onClick={() => setRows(rows.filter(item => item.key !== row.key))}>{t('rows.remove')}</Button>
          </div>
        ))}
        <Button size="sm" disabled={rows.length >= 50} onClick={() => setRows([...rows, blankRow()])}>{t('rows.add')}</Button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={allowAdvance} onChange={e => setAllowAdvance(e.target.checked)} />
          {t('rows.allowAdvance')}
        </label>
      </fieldset>
      {post.isError && <p role="alert" className="mt-3 text-sm text-rose-600 dark:text-rose-300">{locked ? t('rows.unknown') : apiErrorMessage(post.error)}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <strong className="font-mono-num text-sm">
          {total === null ? t('rows.complete') : t('common:fields.total') + ' · ' + formatMinor(total, currencyPrefix)}
        </strong>
        <Button variant="primary" size="sm" disabled={!input.success || paymentDate > todayPktIsoDate() || post.isPending}
          onClick={submit}>
          {post.isPending && t('common:states.posting')}
          {!post.isPending && (unconfirmed ? t('common:actions.retry') : t('rows.post', { count: rows.length }))}
        </Button>
      </div>
    </SheetDialog>
  );
}
