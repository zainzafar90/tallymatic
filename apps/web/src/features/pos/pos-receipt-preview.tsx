import { useState } from 'react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import type { BranchOption } from '../../app/active-branch';
import { formatDisplayCurrency } from '../../app/format-currency';
import { fetchWithNetworkError } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { triggerBlobDownload } from '../../app/whatsapp-share';
import { Button } from '../../components/ui/button';
import type { PosReceiptDto } from './pos.api';
import { PAYMENT_MODE_KEYS } from './pos-cart-panel';

export interface PosReceiptPreviewProps {
  orgName: string;
  branch?: BranchOption | null;
  receipt: PosReceiptDto;
}

export function PosReceiptPreview({ orgName, branch, receipt }: PosReceiptPreviewProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');
  const [downloading, setDownloading] = useState(false);
  const paymentModeKey = PAYMENT_MODE_KEYS[receipt.paymentMode];
  const paymentModeLabel = paymentModeKey ? t(paymentModeKey) : receipt.paymentMode;
  const balanceDue = receipt.balanceDue ?? 0;
  const isCreditReceipt = receipt.saleType === 'credit' || balanceDue > 0;
  const paidAmount = receipt.paid ?? receipt.total;

  async function handleDownloadThermalPdf() {
    if (downloading) {
      return;
    }

    setDownloading(true);

    try {
      const res = await fetchWithNetworkError(`/api/sales/invoices/${encodeURIComponent(receipt.invoiceId)}/pdf?template=mini80mm`, {
        credentials: 'include',
      });

      if (!res.ok) {
        throw new Error(t('receipt.error.thermalFailed', { status: res.status }));
      }

      if (!(res.headers.get('content-type') ?? '').toLowerCase().includes('application/pdf')) {
        throw new Error(t('receipt.error.invalidPdf'));
      }

      const blob = await res.blob();

      triggerBlobDownload(blob, `${receipt.invoiceNumber}-80mm.pdf`);
      toast.success(t('receipt.toast.downloaded', { invoiceNumber: receipt.invoiceNumber }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-4 font-mono-num text-xs text-zinc-900 dark:border-white/20 dark:bg-zinc-900/70 dark:text-zinc-100">
      <div className="flex items-center justify-between border-b border-dashed border-zinc-950/15 pb-2 dark:border-white/15">
        <div>
          <p className="font-sans text-sm font-bold">{orgName}</p>
          {branch && (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {[branch.name, branch.phone, branch.address].filter(Boolean).join(' · ')}
            </p>
          )}
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('receipt.thermalTitle')}</p>
        </div>
        <Button
          size="xs"
          variant="primary"
          disabled={downloading}
          className="shrink-0 whitespace-nowrap"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleDownloadThermalPdf()}
        >
          <Download className="size-3.5" />
          <span>{downloading ? t('receipt.building') : t('receipt.pdfButton')}</span>
        </Button>
      </div>

      <div className="mt-2 space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400">
        <p>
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
              {t('receipt.dueDate')}: <span dir="ltr">{receipt.dueDate}</span>
            </>
          )}
        </p>
        <p>
          {t('receipt.date')}: <span dir="ltr">{receipt.saleDate}</span> · {t('receipt.party')}: {receipt.customerName}
        </p>
      </div>

      <div className="mt-3 space-y-1.5 border-y border-dashed border-zinc-950/15 py-2 dark:border-white/15">
        {receipt.items.map((item, idx) => (
          <div key={`${item.productName}-${idx}`} className="flex items-start justify-between gap-2">
            <div>
              <p className="font-sans font-medium">{item.productName} &times; {item.qty}</p>
              {item.claimExpiresAt && (
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                  {t('receipt.warrantyValid', { date: item.claimExpiresAt })}
                </p>
              )}
            </div>
            <span className="shrink-0 font-semibold"><span dir="ltr">{formatDisplayCurrency(item.lineTotal, currencyPrefix)}</span></span>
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
