import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isWalkInCustomerName, type SalesCreditRefundMode } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../../app/api-error-message';
import { todayPktIsoDate } from '../../../app/format-date';
import { useLocale } from '../../../app/locale-context';
import { invalidateLedgerQueries } from '../../../app/query-keys';
import { useDebouncedValue } from '../../../app/use-debounced-value';
import { AsyncEntityCombobox } from '../../../components/ui/async-entity-combobox';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { usePostingForm } from '../../../components/ui/use-posting-form';
import { SheetDialog } from '../../../components/ui/sheet-dialog';
import { useActiveBankAccounts } from '../../accounting/accounts.queries';
import { hasSessionPermission } from '../../auth/auth.api';
import { useSessionQuery } from '../../auth/auth.queries';
import type { ClaimResolutionKind, ClaimSurplusMode } from '../../khata/khata.types';
import type { SearchPartyHit } from '../../masters/masters-search.api';
import { CASH_ACCOUNT_CODE } from '../payment-method-account';
import {
  fetchReturnableLines, postQuickSalesReturn, postQuickWarrantyClaim, type ReturnableLineDto,
} from './quick-return.api';
import { QuickReturnForm } from './quick-return-form';
import { estimateSingleLineReturnSurplus, resolveDrawerRefundMode } from './return-refund-picker';
import { ReturnableLineList } from './returnable-line-list';

export interface QuickReturnDrawerProps {
  isOpen: boolean;
  initialCustomerId?: string;
  initialInvoiceId?: string;
  initialLineId?: string;
  onClose: () => void;
  onPostedCredit?: (creditId: string) => void;
}

export function QuickReturnDrawer({ isOpen, initialCustomerId = '', initialInvoiceId = '', initialLineId, onClose, onPostedCredit }: QuickReturnDrawerProps) {
  const { t } = useTranslation(['sales', 'common']);
  const { currencyPrefix } = useLocale();
  const qc = useQueryClient();

  const [customerId, setCustomerId] = useState(initialCustomerId);
  const [invoiceFilterId, setInvoiceFilterId] = useState(initialInvoiceId);
  const [search, setSearch] = useState('');
  const [selectedLineId, setSelectedLineId] = useState('');
  const { data: session } = useSessionQuery();
  const allowCredit = hasSessionPermission(session, 'sales_credits', 'add');
  const allowClaim = hasSessionPermission(session, 'customer_claims', 'add');
  const [choice, setMode] = useState<'return_good' | 'warranty_claim'>('return_good');
  const mode = allowCredit ? choice : 'warranty_claim';
  const canPost = mode === 'return_good' ? allowCredit : allowClaim;
  const [resolution, setResolution] = useState<ClaimResolutionKind>('invoice_credit');
  const [replacementLotId, setReplacementLotId] = useState('');
  const [surplusMode, setSurplusMode] = useState<ClaimSurplusMode>('unit_customer_credit');
  const [refundMode, setRefundMode] = useState<SalesCreditRefundMode>('credit_khata');
  const [refundBankCode, setRefundBankCode] = useState(CASH_ACCOUNT_CODE);
  const [qtyStr, setQtyStr] = useState('1');
  const [docDate, setDocDate] = useState(() => todayPktIsoDate());
  const [approvedAmount, setApprovedAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [overrideExpired, setOverrideExpired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const idemRef = useRef(crypto.randomUUID());
  const banksQuery = useActiveBankAccounts();
  const bankAccounts = banksQuery.data?.accounts ?? [];

  const debouncedQ = useDebouncedValue(search, 160);
  const enabled = isOpen && Boolean(customerId || invoiceFilterId || debouncedQ.trim().length >= 2);
  const linesQuery = useQuery({
    queryKey: ['returnable-lines', customerId, invoiceFilterId, initialLineId, debouncedQ],
    queryFn: () => fetchReturnableLines({ customerId: customerId || undefined, invoiceId: invoiceFilterId || undefined, lineId: initialLineId, q: debouncedQ || undefined, limit: 40 }),
    enabled,
  });

  const lines = linesQuery.data?.lines ?? [];
  const matchedCustLine = customerId ? lines.find((l) => l.customerId === customerId) : undefined;
  const customerFallback = matchedCustLine ? { value: matchedCustLine.customerId, label: matchedCustLine.customerName } : undefined;
  const selectedLine: ReturnableLineDto | undefined =
    lines.find((l) => l.lineId === selectedLineId) ?? (invoiceFilterId && lines.length === 1 ? lines[0] : undefined);
  const selectedLineKey = selectedLine?.lineId ?? '';
  const selectedLineMax = selectedLine?.returnableQty ?? 1;
  const selectedLineRate = selectedLine
    ? estimateSingleLineReturnSurplus({ ...selectedLine, qty: Math.min(1, selectedLineMax), unitRemaining: 0 }).estCredit : 0;

  useEffect(() => {
    if (selectedLineKey) {
      setReplacementLotId('');
      setQtyStr(String(Math.min(1, selectedLineMax)));
      setApprovedAmount(selectedLineRate.toFixed(2));
      idemRef.current = crypto.randomUUID();
    }
  }, [selectedLineKey, selectedLineMax, selectedLineRate]);

  async function handlePost() {
    if (submitting || !selectedLine || !canPost || linesQuery.isFetching) {
      return;
    }

    const qty = Number(qtyStr);

    if (!Number.isFinite(qty) || qty <= 0 || qty > selectedLine.returnableQty) {
      toast.error(t('credit.toast.enterQty'));

      return;
    }

    setSubmitting(true);

    try {
      if (mode === 'return_good') {
        const unitRem = selectedLine.unitSliceRemaining ?? selectedLine.invoiceBalanceDue;
        const { surplus: surplusAmt } = estimateSingleLineReturnSurplus({ ...selectedLine, qty, unitRemaining: unitRem });
        const effectiveRefund = resolveDrawerRefundMode(surplusAmt, isWalkInCustomerName(selectedLine.customerName), refundMode);
        const res = await postQuickSalesReturn({
          invoiceId: selectedLine.invoiceId, creditDate: docDate, restockType: 'good_stock',
          refundMode: effectiveRefund,
          refundBankAccountCode: effectiveRefund === 'cash_refund' ? (refundBankCode || undefined) : undefined,
          notes: notes.trim() || undefined,
          lines: [{ invoiceLineId: selectedLine.lineId, productId: selectedLine.productId, qty }],
        }, idemRef.current);

        idemRef.current = crypto.randomUUID();
        await Promise.all([invalidateLedgerQueries(qc), qc.invalidateQueries({ queryKey: ['returnable-lines'] })]);
        toast.success(
          res.credit.refundVoucherNo
            ? t('quickReturn.toast.returnedWithCash', { creditNumber: res.credit.creditNumber, refundVoucherNo: res.credit.refundVoucherNo })
            : t('quickReturn.toast.returned', { creditNumber: res.credit.creditNumber, invoice: selectedLine.invoiceNumber })
        );
        onClose();
        onPostedCredit?.(res.credit.id);
      } else {
        const res = await postQuickWarrantyClaim({
          customerId: selectedLine.customerId, invoiceId: selectedLine.invoiceId, invoiceLineId: selectedLine.lineId,
          claimDate: docDate, qty, resolution,
          replacementLotId: resolution === 'direct_swap' ? replacementLotId || undefined : undefined,
          approvedAmountMajor: resolution === 'partial_allowance' ? approvedAmount.trim() : undefined,
          surplusMode, managerOverrideExpired: overrideExpired, reason: t('quickReturn.defaultClaimReason'), notes: notes.trim() || undefined,
        }, idemRef.current);

        idemRef.current = crypto.randomUUID();
        await Promise.all([invalidateLedgerQueries(qc), qc.invalidateQueries({ queryKey: ['returnable-lines'] })]);
        toast.success(t('quickReturn.toast.claimed', { claimNumber: res.claimNumber, invoice: selectedLine.invoiceNumber }));
        onClose();
      }
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => handlePost());
  const actionLabel = mode === 'return_good' ? t('quickReturn.submitReturn') : t('quickReturn.submitClaim');

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} size="2xl" title={t('quickReturn.title')} subtitle={initialLineId ? t('quickReturn.selectedLine') : t('quickReturn.subtitle')}>
      <form {...formProps} className="space-y-4">
        {!initialLineId && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">{t('common:fields.customer')}</label>
            <AsyncEntityCombobox<SearchPartyHit>
              entityType="customers"
              value={customerId}
              fallbackOption={customerFallback}
              placeholder={t('header.customerPlaceholder')}
              mapOption={(c) => ({ value: c.id, label: c.businessName, description: c.accountNumber })}
              onSelect={(id) => {
                setCustomerId(id);
                setInvoiceFilterId('');
                setSelectedLineId('');
              }}
            />
          </div>

          <Input
            label={t('quickReturn.searchLabel')} value={search} placeholder={t('quickReturn.searchPlaceholder')}
            onChange={(e) => {
              setSearch(e.target.value);
              setSelectedLineId('');
            }}
          />
        </div>}

        {!enabled ? (
          <p className="rounded-xl border border-dashed border-zinc-950/15 py-6 text-center text-xs text-zinc-500 dark:border-white/15 dark:text-zinc-400">
            {t('quickReturn.pickCustomerHint')}
          </p>
        ) : (
          <ReturnableLineList
            lines={lines} selectedLineId={selectedLine?.lineId ?? ''} currencyPrefix={currencyPrefix}
            isLoading={linesQuery.isPending} onSelect={line => setSelectedLineId(line.lineId)}
          />
        )}

        {selectedLine && (
          <QuickReturnForm
            line={selectedLine} currencyPrefix={currencyPrefix} allowCredit={allowCredit} allowClaim={allowClaim}
            mode={mode} resolution={resolution} surplusMode={surplusMode}
            replacementLotId={replacementLotId} onReplacementLot={setReplacementLotId}
            refundMode={refundMode} refundBankCode={refundBankCode} bankAccounts={bankAccounts}
            qtyStr={qtyStr} docDate={docDate} approvedAmount={approvedAmount}
            notes={notes} managerOverrideExpired={overrideExpired}
            onChangeMode={setMode} onChangeResolution={setResolution} onChangeSurplusMode={setSurplusMode}
            onChangeRefundMode={setRefundMode} onChangeRefundBankCode={setRefundBankCode}
            onChangeQty={setQtyStr} onChangeDate={setDocDate} onChangeApprovedAmount={setApprovedAmount}
            onChangeNotes={setNotes} onToggleOverrideExpired={setOverrideExpired}
          />
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button {...postButtonProps} size="sm" variant="primary" disabled={submitting || !selectedLine || !canPost || linesQuery.isFetching}>
            {submitting ? t('quickReturn.posting') : actionLabel}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
