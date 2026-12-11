import { useTranslation } from 'react-i18next';
import type { BranchOption } from '../../app/active-branch';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { useDateFormat } from '../../components/ui/date-text';
import type { PosReceiptDto } from './pos.api';
import { PAYMENT_MODE_KEYS } from './pos-payment-modes';

export interface PosReceiptPreviewProps {
  orgName: string;
  branch?: BranchOption | null;
  receipt: PosReceiptDto;
}

export function PosReceiptPreview({ orgName, branch, receipt }: PosReceiptPreviewProps) {
  const { currencyPrefix } = useLocale();
  const dateFormat = useDateFormat();
  const { t } = useTranslation('pos');
  const paymentModeKey = PAYMENT_MODE_KEYS[receipt.paymentMode];
  const paymentModeLabel = paymentModeKey ? t(paymentModeKey) : receipt.paymentMode;
  const balanceDue = receipt.balanceDue ?? 0;
  const isCreditReceipt = receipt.saleType === 'credit' || balanceDue > 0;
  const paidAmount = receipt.paid ?? receipt.total;

  return (
    <div className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-4 font-mono-num text-xs text-zinc-900 dark:border-white/20 dark:bg-zinc-900/70 dark:text-zinc-100">
      <div className="border-b border-dashed border-zinc-950/15 pb-2 dark:border-white/15">
        <p className="font-sans text-sm font-bold break-words">{orgName}</p>
        {branch && (
          <p className="text-[11px] break-words text-zinc-500 dark:text-zinc-400">
            {[branch.name, branch.phone, branch.address].filter(Boolean).join(' · ')}
          </p>
        )}
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('receipt.thermalTitle')}</p>
      </div>

      <div className="mt-2 space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400">
        <p className="break-words">
          {t('receipt.invoice')}: <span dir="ltr">{receipt.invoiceNumber}</span>
          {receipt.receiptVoucherNo && (
            <>
              {' · '}
              {t('receipt.receipt')}: <span dir="ltr">{receipt.receiptVoucherNo}</span>
            </>
          )}
          {!receipt.receiptVoucherNo && receipt.dueDate && (
            <>
              {' · '}
              {t('receipt.dueDate')}: <span dir="ltr">{formatDisplayDate(receipt.dueDate, dateFormat)}</span>
            </>
          )}
        </p>
        <p className="break-words">
          {t('receipt.date')}: <span dir="ltr">{formatDisplayDate(receipt.saleDate, dateFormat)}</span> · {t('receipt.party')}: {receipt.customerName}
        </p>
        {receipt.notes && <p className="break-words">{t('cart.notes')}: {receipt.notes}</p>}
      </div>

      <div className="mt-3 space-y-1.5 border-y border-dashed border-zinc-950/15 py-2 dark:border-white/15">
        {receipt.items.map((item, idx) => (
          <div key={`${item.productName}-${idx}`} className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-sans font-medium break-words">{item.productName}</p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400" dir="ltr">&times; {item.qty}</p>
              {item.claimExpiresAt && (
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                  {t('receipt.warrantyValid', { date: formatDisplayDate(item.claimExpiresAt, dateFormat) })}
                </p>
              )}
            </div>
            <span className="shrink-0 whitespace-nowrap font-semibold"><span dir="ltr">{formatDisplayCurrency(item.lineTotal, currencyPrefix)}</span></span>
          </div>
        ))}
      </div>

      <div className="mt-2 space-y-1">
        {receipt.discount > 0 && (
          <>
            <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
              <span>{t('receipt.subtotal')}</span>
              <span dir="ltr">{formatDisplayCurrency(receipt.subtotal, currencyPrefix)}</span>
            </div>
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>{t('receipt.discount')}</span>
              <span dir="ltr">-{formatDisplayCurrency(receipt.discount, currencyPrefix)}</span>
            </div>
          </>
        )}
        <div className="flex justify-between font-bold">
          <span>{t('receipt.total')}</span>
          <span dir="ltr">{formatDisplayCurrency(receipt.total, currencyPrefix)}</span>
        </div>
        {isCreditReceipt ? (
          <>
            <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
              <span>
                {paidAmount > 0 ? `${t('receipt.paidNow')} (${paymentModeLabel})` : t('receipt.paidNow')}
              </span>
              <span dir="ltr">{formatDisplayCurrency(paidAmount, currencyPrefix)}</span>
            </div>
            <div className="flex justify-between font-semibold text-amber-700 dark:text-amber-400">
              <span>{t('receipt.onCredit')}</span>
              <span dir="ltr">{formatDisplayCurrency(balanceDue, currencyPrefix)}</span>
            </div>
          </>
        ) : (
          <>
            <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
              <span>{t('receipt.tendered')} ({paymentModeLabel})</span>
              <span dir="ltr">{formatDisplayCurrency(receipt.tendered, currencyPrefix)}</span>
            </div>
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>{t('receipt.changeDue')}</span>
              <span dir="ltr">{formatDisplayCurrency(receipt.change, currencyPrefix)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
