import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { triggerBlobDownload } from '../../app/whatsapp-share';
import { Button } from '../../components/ui/button';
import type { PosReceiptDto } from './pos.api';

export interface PosReceiptPreviewProps {
  orgName: string;
  receipt: PosReceiptDto;
}

export function PosReceiptPreview({ orgName, receipt }: PosReceiptPreviewProps) {
  const { t } = useLocale();
  const [downloading, setDownloading] = useState(false);

  async function handleDownloadThermalPdf() {
    if (downloading) {
      return;
    }

    setDownloading(true);

    try {
      const res = await fetch(`/api/sales/invoices/${encodeURIComponent(receipt.invoiceId)}/pdf?template=mini80mm`, {
        credentials: 'include',
      });

      if (!res.ok) {
        throw new Error(`Thermal PDF failed (${res.status})`);
      }

      if (!(res.headers.get('content-type') ?? '').toLowerCase().includes('application/pdf')) {
        throw new Error('Server did not return a valid PDF');
      }

      const blob = await res.blob();

      triggerBlobDownload(blob, `${receipt.invoiceNumber}-80mm.pdf`);
      toast.success(`Downloaded 80mm thermal PDF for ${receipt.invoiceNumber}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-4 font-mono-num text-xs text-zinc-900 dark:border-white/20 dark:bg-zinc-900/70 dark:text-zinc-100">
      <div className="flex items-center justify-between border-b border-dashed border-zinc-950/15 pb-2 dark:border-white/15">
        <div>
          <p className="font-sans text-sm font-bold">{orgName}</p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">80mm Thermal POS Receipt</p>
        </div>
        <Button size="xs" variant="primary" disabled={downloading} onClick={() => void handleDownloadThermalPdf()}>
          <Download className="size-3.5" />
          <span>{downloading ? 'Building...' : '80mm PDF'}</span>
        </Button>
      </div>

      <div className="mt-2 space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400">
        <p>Invoice: {receipt.invoiceNumber} · Receipt: {receipt.receiptVoucherNo}</p>
        <p>Date: {receipt.saleDate} · Party: {receipt.customerName}</p>
      </div>

      <div className="mt-3 space-y-1.5 border-y border-dashed border-zinc-950/15 py-2 dark:border-white/15">
        {receipt.items.map((item, idx) => (
          <div key={`${item.productName}-${idx}`} className="flex items-start justify-between gap-2">
            <div>
              <p className="font-sans font-medium">{item.productName} &times; {item.qty}</p>
              {item.claimExpiresAt && (
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                  Warranty valid until {item.claimExpiresAt}
                </p>
              )}
            </div>
            <span className="shrink-0 font-semibold">{formatCurrency(item.lineTotal, t.currencyPrefix)}</span>
          </div>
        ))}
      </div>

      <div className="mt-2 space-y-1">
        <div className="flex justify-between font-bold">
          <span>TOTAL</span>
          <span>{formatCurrency(receipt.total, t.currencyPrefix)}</span>
        </div>
        <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
          <span>Tendered ({receipt.paymentMode})</span>
          <span>{formatCurrency(receipt.tendered, t.currencyPrefix)}</span>
        </div>
        <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
          <span>Change Due</span>
          <span>{formatCurrency(receipt.change, t.currencyPrefix)}</span>
        </div>
      </div>
    </div>
  );
}
