import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { useDateFormat } from '../../components/ui/date-text';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useQuotationDetail } from './quotations.queries';

export type QuotePrintTemplateKind = 'a4' | 'mini80mm' | 'urdu';

export interface QuotationPrintModalProps {
  quoteId: string | null;
  onClose: () => void;
}

const QUOTE_TEMPLATES: Array<{ id: QuotePrintTemplateKind; labelKey: 'print.templates.a4En' | 'print.templates.mini' | 'print.templates.urdu' }> = [
  { id: 'a4', labelKey: 'print.templates.a4En' },
  { id: 'mini80mm', labelKey: 'print.templates.mini' },
  { id: 'urdu', labelKey: 'print.templates.urdu' },
];

function QuotationPdfBody({ quoteId }: { quoteId: string }) {
  const { t } = useTranslation('sales');
  const dateFormat = useDateFormat();
  const [template, setTemplate] = useState<QuotePrintTemplateKind>('a4');
  const detailQuery = useQuotationDetail(quoteId);
  const d = detailQuery.data;
  const verSuffix = d ? `&v=${d.quotation.version}` : '';
  const pdfUrl = `/api/sales/quotes/${encodeURIComponent(quoteId)}/pdf?template=${template}${verSuffix}`;

  const summary = d
    ? [
        `${d.org.name} — ${t('quotations.print.docLabel')} ${d.quotation.docNumber}`,
        `${t('quotations.print.dateLine', { date: formatDisplayDate(d.quotation.docDate, dateFormat), party: d.customer.name })}`,
        d.quotation.reference ? `${t('quotations.columns.docNo')}: ${d.quotation.reference}` : '',
        `${t('quotations.print.totalsLine', { qty: d.quotation.totalQty, total: formatCurrency(d.quotation.total, d.org.currency) })}`,
      ]
        .filter(Boolean)
        .join('\n')
    : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {QUOTE_TEMPLATES.map((tpl) => (
          <Button
            key={tpl.id}
            size="xs"
            variant={template === tpl.id ? 'dark' : 'outline'}
            onClick={() => setTemplate(tpl.id)}
          >
            {t(tpl.labelKey)}
          </Button>
        ))}
      </div>

      <PdfDocumentViewer
        pdfUrl={pdfUrl}
        filename={d?.quotation.docNumber ?? 'sales-quotation'}
        sharePhone={d?.customer.phone}
        shareSummary={summary}
      />
    </div>
  );
}

export function QuotationPrintModal({ quoteId, onClose }: QuotationPrintModalProps) {
  const { t } = useTranslation('sales');

  return (
    <SheetDialog
      isOpen={Boolean(quoteId)}
      onClose={onClose}
      title={t('quotations.print.title')}
      subtitle={t('quotations.print.subtitle')}
      size="xl"
    >
      {quoteId && <QuotationPdfBody key={quoteId} quoteId={quoteId} />}
    </SheetDialog>
  );
}
