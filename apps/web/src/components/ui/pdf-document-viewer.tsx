import { useEffect, useState } from 'react';
import { Copy, Download, ExternalLink, MessageCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { buildWhatsAppShareUrl, triggerBlobDownload } from '../../app/whatsapp-share';
import { Button } from './button';

export interface PdfDocumentViewerProps {
  pdfUrl: string;
  filename: string;
  sharePhone?: string;
  shareSummary?: string;
  heightClass?: string;
}

interface PdfState {
  status: 'loading' | 'ready' | 'error';
  blob: Blob | null;
  blobUrl: string | null;
  errorMessage: string;
}

export function PdfDocumentViewer({
  pdfUrl,
  filename,
  sharePhone,
  shareSummary,
  heightClass = 'h-[65vh]',
}: PdfDocumentViewerProps) {
  const [reloadNonce, setReloadNonce] = useState(0);
  const [state, setState] = useState<PdfState>({ status: 'loading', blob: null, blobUrl: null, errorMessage: '' });

  useEffect(() => {
    const cleanUrl = pdfUrl.trim();

    if (!cleanUrl) {
      setState({ status: 'error', blob: null, blobUrl: null, errorMessage: 'No PDF URL specified' });

      return;
    }

    const controller = new AbortController();
    let createdUrl: string | null = null;

    setState({ status: 'loading', blob: null, blobUrl: null, errorMessage: '' });

    void (async () => {
      try {
        const res = await fetch(cleanUrl, { credentials: 'include', signal: controller.signal });

        if (!res.ok) {
          throw new Error(`PDF generation failed (${res.status})`);
        }

        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

        if (!contentType.includes('application/pdf')) {
          throw new Error('Server did not return a PDF document');
        }

        const blob = await res.blob();

        if (controller.signal.aborted) {
          return;
        }

        createdUrl = URL.createObjectURL(blob);
        setState({ status: 'ready', blob, blobUrl: createdUrl, errorMessage: '' });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }

        setState({ status: 'error', blob: null, blobUrl: null, errorMessage: (err as Error).message });
      }
    })();

    return () => {
      controller.abort();

      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [pdfUrl, reloadNonce]);

  function handleDownload() {
    if (!state.blob) {
      return;
    }

    triggerBlobDownload(state.blob, filename);
    toast.success(`Downloaded ${filename}.pdf`);
  }

  function handleOpenNewTab() {
    if (!pdfUrl.trim()) {
      return;
    }

    window.open(pdfUrl, '_blank', 'noopener,noreferrer');
  }

  async function handleCopySummary() {
    if (!shareSummary) {
      return;
    }

    try {
      await navigator.clipboard.writeText(shareSummary);
      toast.success('Voucher summary copied');
    } catch {
      toast.error('Clipboard copy unavailable');
    }
  }

  function handleWhatsApp() {
    if (!shareSummary) {
      return;
    }

    window.open(buildWhatsAppShareUrl(sharePhone, shareSummary), '_blank', 'noopener,noreferrer');
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {shareSummary && (
          <>
            <Button type="button" size="xs" variant="outline" onClick={() => void handleCopySummary()}>
              <Copy className="size-3.5" />
              <span>Copy Summary</span>
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={handleWhatsApp}>
              <MessageCircle className="size-3.5" />
              <span>WhatsApp</span>
            </Button>
          </>
        )}
        <Button type="button" size="xs" variant="outline" onClick={handleOpenNewTab} disabled={state.status !== 'ready'}>
          <ExternalLink className="size-3.5" />
          <span>Open / Print PDF</span>
        </Button>
        <Button type="button" size="xs" variant="primary" onClick={handleDownload} disabled={!state.blob}>
          <Download className="size-3.5" />
          <span>Download PDF</span>
        </Button>
      </div>

      {state.status === 'loading' && (
        <div className={`flex ${heightClass} items-center justify-center rounded-xl border border-zinc-950/10 bg-zinc-50 text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-950/60 dark:text-zinc-400`}>
          Generating vector PDF on server...
        </div>
      )}

      {state.status === 'error' && (
        <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
          <span>{state.errorMessage}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
            <RefreshCw className="size-3.5" />
            <span>Retry</span>
          </Button>
        </div>
      )}

      {state.status === 'ready' && state.blobUrl && (
        <iframe
          src={state.blobUrl}
          title={`${filename}.pdf`}
          className={`${heightClass} w-full rounded-xl border border-zinc-950/10 bg-white dark:border-white/10`}
        />
      )}
    </div>
  );
}
