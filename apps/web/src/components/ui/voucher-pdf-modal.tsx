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
  sharePhone?: string;
  shareSummary?: string;
  onClose: () => void;
}

function VoucherPdfBody({
  basePdfUrl,
  filename,
  supportsThermal,
  sharePhone,
  shareSummary,
}: {
  basePdfUrl: string;
  filename: string;
  supportsThermal: boolean;
  sharePhone?: string;
  shareSummary?: string;
}) {
  const { t } = useTranslation('ui');
  const [template, setTemplate] = useState<'a4' | 'mini80mm'>('a4');
  const separator = basePdfUrl.includes('?') ? '&' : '?';
  const pdfUrl = supportsThermal ? `${basePdfUrl}${separator}template=${template}` : basePdfUrl;

  return (
    <div className="space-y-3">
      {supportsThermal && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant={template === 'a4' ? 'dark' : 'outline'} onClick={() => setTemplate('a4')}>
            {t('voucher.a4')}
          </Button>
          <Button size="xs" variant={template === 'mini80mm' ? 'dark' : 'outline'} onClick={() => setTemplate('mini80mm')}>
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
  sharePhone,
  shareSummary,
  onClose,
}: VoucherPdfModalProps) {
  if (!isOpen || !basePdfUrl) {
    return null;
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} title={title} size="lg">
      <VoucherPdfBody
        key={basePdfUrl}
        basePdfUrl={basePdfUrl}
        filename={filename}
        supportsThermal={supportsThermal}
        sharePhone={sharePhone}
        shareSummary={shareSummary}
      />
    </SheetDialog>
  );
}
