import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Copy, Download, ExternalLink, MessageCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { stripBidiControls } from '../../app/format-currency';
import { fetchWithNetworkError } from '../../app/http-client';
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
  error: PdfError | null;
}

type PdfError = { kind: 'noUrl' | 'notPdf' | 'networkError' } | { kind: 'failed'; status: number };

const PDF_ERROR_KEYS = { noUrl: 'pdf.noUrl', notPdf: 'pdf.notPdf', networkError: 'pdf.networkError' } as const;

class PdfLoadError extends Error {
  constructor(readonly detail: PdfError) {
    super(detail.kind);
  }
}

function describePdfError(error: PdfError | null, t: TFunction<['ui', 'common']>): string {
  if (!error) {
    return '';
  }

  if (error.kind === 'failed') {
    return t('pdf.failed', { status: error.status });
  }

  return t(PDF_ERROR_KEYS[error.kind]);
}

export function PdfDocumentViewer({
  pdfUrl,
  filename,
  sharePhone,
  shareSummary,
  heightClass = 'h-[65vh]',
}: PdfDocumentViewerProps) {
  const { t } = useTranslation(['ui', 'common']);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [state, setState] = useState<PdfState>({ status: 'loading', blob: null, blobUrl: null, error: null });
  const canPreview = typeof navigator !== 'undefined' && navigator.pdfViewerEnabled !== false;

  useEffect(() => {
    const cleanUrl = pdfUrl.trim();

    if (!cleanUrl) {
      setState({ status: 'error', blob: null, blobUrl: null, error: { kind: 'noUrl' } });

      return;
    }

    const controller = new AbortController();
    let createdUrl: string | null = null;

    setState({ status: 'loading', blob: null, blobUrl: null, error: null });

    void (async () => {
      try {
        const res = await fetchWithNetworkError(cleanUrl, { credentials: 'include', signal: controller.signal });

        if (!res.ok) {
          throw new PdfLoadError({ kind: 'failed', status: res.status });
        }

        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

        if (!contentType.includes('application/pdf')) {
          throw new PdfLoadError({ kind: 'notPdf' });
        }

        const blob = await res.blob();

        if (controller.signal.aborted) {
          return;
        }

        createdUrl = URL.createObjectURL(blob);
        setState({ status: 'ready', blob, blobUrl: createdUrl, error: null });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }

        const detail: PdfError = err instanceof PdfLoadError ? err.detail : { kind: 'networkError' };

        setState({ status: 'error', blob: null, blobUrl: null, error: detail });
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
    toast.success(t('pdf.downloaded', { filename }));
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
      await navigator.clipboard.writeText(stripBidiControls(shareSummary));
      toast.success(t('pdf.summaryCopied'));
    } catch {
      toast.error(t('pdf.clipboardUnavailable'));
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
              <span>{t('pdf.copySummary')}</span>
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={handleWhatsApp}>
              <MessageCircle className="size-3.5" />
              <span>{t('pdf.whatsApp')}</span>
            </Button>
          </>
        )}
        <Button type="button" size="xs" variant="outline" onClick={handleOpenNewTab} disabled={state.status !== 'ready'}>
          <ExternalLink className="size-3.5" />
          <span>{t('pdf.openPrint')}</span>
        </Button>
        <Button type="button" size="xs" variant="primary" onClick={handleDownload} disabled={!state.blob}>
          <Download className="size-3.5" />
          <span>{t('pdf.download')}</span>
        </Button>
      </div>

      {state.status === 'loading' && (
        <div className={`flex ${heightClass} items-center justify-center rounded-xl border border-zinc-950/10 bg-zinc-50 text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-950/60 dark:text-zinc-400`}>
          {t('pdf.generating')}
        </div>
      )}

      {state.status === 'error' && (
        <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
          <span>{describePdfError(state.error, t)}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
            <RefreshCw className="size-3.5" />
            <span>{t('common:actions.retry')}</span>
          </Button>
        </div>
      )}

      {state.status === 'ready' && !canPreview && (
        <p className="rounded-xl border border-zinc-950/10 p-4 text-sm text-zinc-600 dark:border-white/10 dark:text-zinc-300">
          {t('pdf.noPreview')}
        </p>
      )}
      {state.status === 'ready' && canPreview && state.blobUrl && (
        <iframe
          src={state.blobUrl}
          title={`${filename}.pdf`}
          className={`${heightClass} w-full rounded-xl border border-zinc-950/10 bg-white dark:border-white/10`}
        />
      )}
    </div>
  );
}
