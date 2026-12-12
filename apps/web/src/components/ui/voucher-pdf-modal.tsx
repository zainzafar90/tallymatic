import type { DocumentTemplate } from '@tezaccount/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './button';
import { PdfDocumentViewer } from './pdf-document-viewer';
import { SheetDialog } from './sheet-dialog';

export interface VoucherPdfModalProps {
  isOpen: boolean;
  title: string;
  basePdfUrl: string | null;
  filename: string;
  supportsThermal?: boolean;
  defaultTemplate?: DocumentTemplate;
  sharePhone?: string;
  shareSummary?: string;
  onClose: () => void;
}

function VoucherPdfBody({
  basePdfUrl,
  filename,
  supportsThermal,
  defaultTemplate,
  sharePhone,
  shareSummary,
}: {
  basePdfUrl: string;
  filename: string;
  supportsThermal: boolean;
  defaultTemplate: DocumentTemplate;
  sharePhone?: string;
  shareSummary?: string;
}) {
  const { t } = useTranslation('ui');
  const [override, setTemplate] = useState<DocumentTemplate>();
  const template = override ?? defaultTemplate;
  const separator = basePdfUrl.includes('?') ? '&' : '?';
  const pdfUrl = supportsThermal ? `${basePdfUrl}${separator}template=${template}` : basePdfUrl;

  return (
    <div className="space-y-3">
      {supportsThermal && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" aria-pressed={template === 'a4'} variant={template === 'a4' ? 'dark' : 'outline'} onClick={() => setTemplate('a4')}>
            {t('voucher.a4')}
          </Button>
          <Button size="xs" aria-pressed={template === 'mini80mm'} variant={template === 'mini80mm' ? 'dark' : 'outline'} onClick={() => setTemplate('mini80mm')}>
            {t('voucher.thermal')}
          </Button>
        </div>
      )}
      <PdfDocumentViewer
        pdfUrl={pdfUrl}
        filename={filename}
        sharePhone={sharePhone}
        shareSummary={shareSummary}
      />
    </div>
  );
}

export function VoucherPdfModal({
  isOpen,
  title,
  basePdfUrl,
  filename,
  supportsThermal = true,
  defaultTemplate = 'a4',
  sharePhone,
  shareSummary,
  onClose,
}: VoucherPdfModalProps) {
  if (!isOpen || !basePdfUrl) {
    return null;
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} title={title} size="xl">
      <VoucherPdfBody
        key={basePdfUrl}
        basePdfUrl={basePdfUrl}
        filename={filename}
        supportsThermal={supportsThermal}
        defaultTemplate={defaultTemplate}
        sharePhone={sharePhone}
        shareSummary={shareSummary}
      />
    </SheetDialog>
  );
}
