import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isWalkInCustomerName, type SalesCreditRefundMode } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { CASH_ACCOUNT_CODE } from './payment-method-account';
import { estimateCreditReturnSurplus, resolveDrawerRefundMode, ReturnRefundPicker } from './quick-return/return-refund-picker';
import { useSalesInvoiceDetail } from './sales-register.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface SalesCreditDrawerProps {
  invoiceId: string | null;
  onClose: () => void;
  onPosted?: (creditId: string) => void;
}

export function SalesCreditDrawer({ invoiceId, onClose, onPosted }: SalesCreditDrawerProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const qc = useQueryClient();
  const detailQuery = useSalesInvoiceDetail(invoiceId);
  const banksQuery = useActiveBankAccounts();
  const [creditDate, setCreditDate] = useState(() => todayPktIsoDate());
  const [restockType, setRestockType] = useState<'good_stock' | 'quarantine_claim'>('good_stock');
  const [refundMode, setRefundMode] = useState<SalesCreditRefundMode>('credit_khata');
  const [refundBankCode, setRefundBankCode] = useState(CASH_ACCOUNT_CODE);
  const [notes, setNotes] = useState('');
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (!invoiceId) {
    return null;
  }

  const detail = detailQuery.data;
  const bankAccounts = banksQuery.data?.accounts ?? [];
  const returnableLines = (detail?.lines ?? []).map(line => ({
    ...line, qty: line.qtyBase ?? line.qty, creditedQty: line.creditedQty + (line.claimedQty ?? 0),
  })).filter(line => line.qty > line.creditedQty);
  const estSurplus = estimateCreditReturnSurplus({
    lines: returnableLines,
    slices: detail?.slices ?? [],
    qtyByLine,
    fallbackBalanceDue: detail?.invoice.balanceDue ?? 0,
  });
  const isWalkIn = isWalkInCustomerName(detail?.customer.name ?? '');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (submitting || !detail) {
      return;
    }

    const lines = returnableLines
      .map((l) => ({
        invoiceLineId: l.id,
        productId: l.productId,
        qty: Number(qtyByLine[l.id] ?? '0'),
      }))
      .filter((l) => Number.isFinite(l.qty) && l.qty > 0);

    if (lines.length === 0) {
      toast.error(t('credit.toast.enterQty'));

      return;
    }

    setSubmitting(true);

    try {
      const effectiveRefund = resolveDrawerRefundMode(estSurplus, isWalkIn, refundMode);
      const res = await requestJson<{ credit: { id: string; creditNumber: string; refundVoucherNo?: string | null } }>('/api/sales/credits', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({
          invoiceId: detail.invoice.id, creditDate, restockType, refundMode: effectiveRefund,
          refundBankAccountCode: effectiveRefund === 'cash_refund' ? (refundBankCode || undefined) : undefined,
          notes: notes.trim() || undefined, lines,
        }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(qc);
      toast.success(
        res.credit.refundVoucherNo
          ? t('quickReturn.toast.returnedWithCash', { creditNumber: res.credit.creditNumber, refundVoucherNo: res.credit.refundVoucherNo })
          : t('credit.toast.posted', { creditNumber: res.credit.creditNumber })
      );
      onClose();
      onPosted?.(res.credit.id);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(invoiceId)}
      onClose={onClose}
      size="2xl"
      title={detail ? t('credit.titleWithNo', { number: detail.invoice.invoiceNumber }) : t('credit.title')}
      subtitle={t('credit.subtitle')}
    >
      {detailQuery.isError && (
        <QueryErrorState title={t('credit.loadFailed')} error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
      )}
      {detailQuery.isPending && !detail && (
        <div className="py-8 text-center text-sm text-zinc-500">{t('credit.loading')}</div>
      )}
      {detail && (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input type="date" label={t('credit.creditDate')} value={creditDate} onChange={(e) => setCreditDate(e.target.value)} required />
            <Select
              label={t('credit.restockDestination')}
              value={restockType}
              options={[
                { value: 'good_stock', label: t('credit.restock.good_stock') },
                { value: 'quarantine_claim', label: t('credit.restock.quarantine_claim') },
              ]}
              onChange={(v) => setRestockType(v as 'good_stock' | 'quarantine_claim')}
            />
          </div>

          <div className="divide-y divide-zinc-950/10 rounded-xl border border-zinc-950/10 dark:divide-white/10 dark:border-white/10">
            {returnableLines.length === 0 ? (
              <p className="p-4 text-center text-xs text-zinc-500">{t('credit.allCredited')}</p>
            ) : (
              returnableLines.map((line) => {
                const maxQty = Math.max(0, line.qty - line.creditedQty);

                return (
                  <div key={line.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-zinc-950 dark:text-white">{line.productCode} · {line.productName}{line.serialNumber && ' · ' + line.serialNumber}</p>
                      <p className="text-zinc-500">
                        {t('credit.lineSummary', { billed: line.qty, credited: line.creditedQty, rate: isolateLtr(formatDisplayCurrency(line.unitPrice, currencyPrefix)) })}
                      </p>
                    </div>
                    <div className="flex items-end gap-1.5">
                      <div className="w-28">
                        <Input
                          type="number"
                          min={0}
                          max={maxQty}
                          step="1"
                          inputMode="numeric"
                          label={t('credit.returnMax', { max: maxQty })}
                          value={qtyByLine[line.id] ?? ''}
                          placeholder="0"
                          onChange={(e) => setQtyByLine((prev) => ({ ...prev, [line.id]: e.target.value }))}
                          isMono
                        />
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => setQtyByLine((prev) => ({ ...prev, [line.id]: String(maxQty) }))}
                      >
                        {t('credit.fullQty', { qty: maxQty })}
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <ReturnRefundPicker
            surplusAmount={estSurplus}
            isWalkIn={isWalkIn}
            refundMode={refundMode}
            refundBankCode={refundBankCode}
            bankAccounts={bankAccounts}
            currencyPrefix={currencyPrefix}
            onChangeRefundMode={setRefundMode}
            onChangeBankCode={setRefundBankCode}
          />

          <Input label={t('credit.reasonNotes')} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('credit.reasonPlaceholder')} />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
            <Button type="submit" size="sm" variant="primary" disabled={submitting || returnableLines.length === 0}>
              {submitting ? t('credit.postingSc') : t('credit.postCreditNote')}
            </Button>
          </div>
        </form>
      )}
    </SheetDialog>
  );
}
