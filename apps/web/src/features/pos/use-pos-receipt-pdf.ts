import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { fetchWithNetworkError } from '../../app/http-client';
import { triggerBlobDownload } from '../../app/whatsapp-share';
import type { PosReceiptDto } from './pos.api';

type PdfAction = 'download' | 'print';

const PRINT_FRAME_TTL_MS = 60_000;

function printPdfBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');

  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.src = url;
  frame.onload = () => frame.contentWindow?.print();
  document.body.appendChild(frame);
  globalThis.setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, PRINT_FRAME_TTL_MS);
}

export function usePosReceiptPdf(receipt: PosReceiptDto) {
  const { t } = useTranslation('pos');
  const [pending, setPending] = useState<PdfAction | null>(null);

  async function fetchThermalPdf(): Promise<Blob> {
    const res = await fetchWithNetworkError(`/api/sales/invoices/${encodeURIComponent(receipt.invoiceId)}/pdf?template=mini80mm`, {
      credentials: 'include',
    });

    if (!res.ok) {
      throw new Error(t('receipt.error.thermalFailed', { status: res.status }));
    }

    if (!(res.headers.get('content-type') ?? '').toLowerCase().includes('application/pdf')) {
      throw new Error(t('receipt.error.invalidPdf'));
    }

    return res.blob();
  }

  async function run(action: PdfAction) {
    if (pending) {
      return;
    }

    setPending(action);

    try {
      const blob = await fetchThermalPdf();

      if (action === 'print') {
        printPdfBlob(blob);

        return;
      }

      triggerBlobDownload(blob, `${receipt.invoiceNumber}-80mm.pdf`);
      toast.success(t('receipt.toast.downloaded', { invoiceNumber: receipt.invoiceNumber }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setPending(null);
    }
  }

  return {
    pending,
    download: () => void run('download'),
    print: () => void run('print'),
  };
}
