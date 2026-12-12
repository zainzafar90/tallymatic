import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { minorToDecimalString, toMinor, type SavedDocumentDraft } from '@tezaccount/shared';
import { useDocumentDraft } from '../drafts/use-document-draft';
import { apiErrorMessage } from '../../app/api-error-message';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useKhataOverview } from './khata.queries';
import {
  buildReceivePlan, describeFullBalance, oldestFirst, parseMinorOrZero, resolveReceiptRoute, resolveSplitMode,
  invalidInvoicePicks, selectableBankAccounts, sumOpenMinor, type SplitMode,
} from './receive-payment-plan';
import { isReceiveReady } from './receive-payment-ready';
import { buildReceiveRequest, type ReceiveFormValues, type ReceiveRequest } from './receive-payment-request';
import { createPostingSession } from './receive-payment-session';
import { useReceivePaymentMutation } from './receive-payment.queries';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY: ReceiveFormValues = {
  customerId: '', paymentDate: '', amount: '', wht: '', method: 'cash', bankCode: '', chequeNo: '', chequeBank: '',
  chequeDate: '', notes: '', splitMode: 'pro_rata',
};

export function useReceivePayment(params: { partyId?: string; invoiceId?: string; onClose: () => void }) {
  const { t } = useTranslation(['ledger', 'common']);
  const [values, setValues] = useState<ReceiveFormValues>({ ...EMPTY, customerId: params.partyId ?? '' });
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [keepAdvance, setKeepAdvance] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [splitChoice, setSplitChoice] = useState<SplitMode | undefined>();
  const [pending, setPending] = useState(false);
  const [session] = useState(() => createPostingSession<ReceiveRequest>());
  const drafts = useDocumentDraft();
  const prefilled = useRef(false);
  const safeId = UUID_RE.test(values.customerId) ? values.customerId : undefined;
  const khata = useKhataOverview(true, { limit: 1, slim: true, customerId: safeId });
  const bankQuery = useActiveBankAccounts();
  const mutation = useReceivePaymentMutation();
  const today = khata.data?.today ?? '';
  const activePaymentDate = values.paymentDate || today;
  const activeChequeDate = values.chequeDate || today;
  const route = resolveReceiptRoute(values.method, activeChequeDate, today);
  const customer = safeId ? khata.data?.customers.find((c) => c.id === safeId) : undefined;
  const openInvoices = useMemo(
    () =>
      oldestFirst(
        (customer?.invoices ?? []).filter(
          (inv) => inv.balanceDue > 0 && (route === 'pdc' || !activePaymentDate || inv.invoiceDate <= activePaymentDate)
        )
      ),
    [customer?.invoices, route, activePaymentDate]
  );
  const banks = selectableBankAccounts(bankQuery.data?.accounts ?? []);
  const splitMode = resolveSplitMode(khata.data?.org.trancheDefaultMode, splitChoice);
  const full = describeFullBalance(sumOpenMinor(openInvoices), customer ? toMinor(customer.openReceivable.toFixed(2)) : 0n);
  const hasPicks = Object.values(picks).some((v) => parseMinorOrZero(v) > 0n);
  const stalePicks = invalidInvoicePicks(openInvoices, picks);
  const totalMinor = parseMinorOrZero(values.amount) + parseMinorOrZero(values.wht);
  const plan = buildReceivePlan(openInvoices, totalMinor, splitMode ?? 'pro_rata', hasPicks ? picks : undefined);
  const pdcBlocked = route === 'pdc' && (hasPicks || parseMinorOrZero(values.wht) > 0n);
  const effective = { ...values, paymentDate: activePaymentDate, chequeDate: activeChequeDate, splitMode: splitMode ?? values.splitMode };
  const dateValid = route === 'pdc' || (activePaymentDate !== '' && activePaymentDate <= today);
  const ready = isReceiveReady({ values: effective, plan, route, keepAdvance, hasPicks, splitKnown: splitMode !== undefined })
    && today !== '' && dateValid && !mutation.isPending && !drafts.open && !stalePicks && Boolean(customer) && !khata.isFetching;
  const unitCount = new Set(openInvoices.flatMap((inv) => inv.unitSlices.map((s) => s.businessUnitId))).size;

  useEffect(() => {
    const match = openInvoices.find((inv) => inv.id === params.invoiceId);

    if (!params.invoiceId || prefilled.current || !match) {
      return;
    }

    prefilled.current = true;
    setValues((v) => ({ ...v, amount: match.balanceDue.toFixed(2) }));
    setPicks({ [match.id]: match.balanceDue.toFixed(2) });
  }, [params.invoiceId, openInvoices]);

  function patch(next: Partial<ReceiveFormValues>) {
    if (next.splitMode) {
      setSplitChoice(next.splitMode);
    }

    setValues((v) => ({ ...v, ...next }));
    setKeepAdvance(false);
  }

  function selectCustomer(id: string) {
    setPicks({});
    patch({ customerId: id, amount: '' });
  }

  function changePaymentDate(paymentDate: string) {
    setPicks({});
    patch({ paymentDate });
  }

  function fillFullBalance() {
    setPicks({});
    patch({ amount: minorToDecimalString(full.amountMinor) });
  }

  function handlePick(id: string, value: string) {
    setPicks((p) => ({ ...p, [id]: value }));
    setKeepAdvance(false);
  }

  function restore(row: SavedDocumentDraft) {
    if (row.payload.kind !== 'receipt') {
      throw new Error('Receipt draft required');
    }

    prefilled.current = true;
    setPicks(row.payload.picks);
    setValues(row.payload.values);
    setSplitChoice(row.payload.values.splitMode);
    setKeepAdvance(false);
    setMoreOpen(true);
  }

  function clearPicks() {
    setPicks({});
    setKeepAdvance(false);
  }

  async function handlePost() {
    if (!ready && !pending) {
      return;
    }

    try {
      const res = await session.run(
        buildReceiveRequest(effective, plan, today),
        (request, idempotencyKey) => mutation.mutateAsync({ request, idempotencyKey, draft: drafts.source })
      );

      if (res) {
        toast.success(t(res.route === 'pdc' ? 'receive.chequeSaved' : 'toast.tranchePosted', { voucherNo: res.reference, chequeNo: res.reference }));
        params.onClose();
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

  function retryLoad() {
    void khata.refetch();
    void bankQuery.refetch();
  }

  return {
    drafts, restore, stalePicks, clearPicks,
    values, effective, picks, keepAdvance, setKeepAdvance, moreOpen, setMoreOpen, pending,
    khata, bankQuery, mutation, today, activePaymentDate, activeChequeDate, route, customer,
    openInvoices, banks, full, hasPicks, plan, pdcBlocked, ready, unitCount,
    patch, selectCustomer, changePaymentDate, fillFullBalance, handlePick, handlePost, startOver, retryLoad,
  };
}
