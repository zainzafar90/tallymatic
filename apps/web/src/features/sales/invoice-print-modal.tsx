import { useState } from 'react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { useDateFormat } from '../../components/ui/date-text';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePrintTemplate } from '../settings/use-print-template';
import { useSalesInvoiceDetail } from './sales-register.queries';

export type PrintTemplateKind = 'mini' | 'urdu' | 'a4_en' | 'journal_fifo' | 'delivery_note';

export interface InvoicePrintModalProps {
  invoiceId: string | null;
  initialTemplate?: PrintTemplateKind;
  manualStyle?: boolean;
  onClose: () => void;
}

type SalesKey = ParseKeys<'sales'>;

const TEMPLATES: Array<{ id: PrintTemplateKind; apiTemplate: string; labelKey: SalesKey; costOnly?: boolean }> = [
  { id: 'a4_en', apiTemplate: 'a4', labelKey: 'print.templates.a4En' },
  { id: 'mini', apiTemplate: 'mini80mm', labelKey: 'print.templates.mini' },
  { id: 'urdu', apiTemplate: 'urdu', labelKey: 'print.templates.urdu' },
  { id: 'delivery_note', apiTemplate: 'delivery_note', labelKey: 'print.templates.deliveryNote' },
  { id: 'journal_fifo', apiTemplate: 'journal_fifo', labelKey: 'print.templates.journalFifo', costOnly: true },
];

function InvoicePdfBody({ invoiceId, initialTemplate, manualStyle }: { invoiceId: string; initialTemplate: PrintTemplateKind; manualStyle?: boolean }) {
  const { t } = useTranslation(['sales', 'ui']);
  const dateFormat = useDateFormat();
  const [template, setTemplate] = useState<PrintTemplateKind>(initialTemplate);
  const detailQuery = useSalesInvoiceDetail(invoiceId);
  const data = detailQuery.data;
  const source = data?.invoice.docType === 'SC' ? 'SC' : 'SI';
  const type = template === 'delivery_note' ? 'GDNSI' : source;
  const named = usePrintTemplate(!data || template === 'journal_fifo' ? undefined : type, manualStyle && type !== 'GDNSI');
  const hideCost = Boolean((data as { hideCostAndMargin?: boolean } | undefined)?.hideCostAndMargin);
  const availableTemplates = TEMPLATES.filter((tpl) => !tpl.costOnly || !hideCost);
  const activeTpl = availableTemplates.find((tpl) => tpl.id === (named.selected?.style ?? template)) ?? availableTemplates[0];
  const apiTpl = activeTpl ? activeTpl.apiTemplate : 'a4';
  const pdfUrl = `/api/sales/invoices/${encodeURIComponent(invoiceId)}/pdf?template=${apiTpl}`;
  const summary = data
    ? [
        t('print.summary.header', {
          org: data.org.name,
          docLabel: data.invoice.docType === 'SC' ? t('print.creditNote') : t('print.invoice'),
          number: data.invoice.invoiceNumber,
        }),
        t('print.summary.dateParty', { date: formatDisplayDate(data.invoice.invoiceDate, dateFormat), party: data.customer.name }),
        t('print.summary.totals', {
          total: formatCurrency(data.invoice.total, data.org.currency),
          balance: formatCurrency(data.invoice.balanceDue, data.org.currency),
        }),
        data.customer.liveKhataToken
          ? t('print.summary.liveStatement', { url: `${window.location.origin}/khata/${encodeURIComponent(data.customer.liveKhataToken)}` })
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : undefined;

  if (detailQuery.isPending) {
    return <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('ui:pdf.generating')}</p>;
  }

  return (
    <div className="space-y-4">
      {named.selector}
      <div className="flex flex-wrap gap-1.5">
        {availableTemplates.map((tpl) => (
          <Button
            key={tpl.id}
            size="xs"
            variant={activeTpl?.id === tpl.id ? 'dark' : 'outline'}
            onClick={() => {
              named.setChoice(tpl.id === 'delivery_note' ? undefined : '');
              setTemplate(tpl.id);
            }}
          >
            {t(tpl.labelKey)}
          </Button>
        ))}
      </div>

      <PdfDocumentViewer
        pdfUrl={pdfUrl}
        filename={named.filename(data?.invoice.invoiceNumber ?? 'sales-invoice')}
        sharePhone={data?.customer.phone}
        shareSummary={summary}
      />
    </div>
  );
}

export function InvoicePrintModal({ invoiceId, initialTemplate = 'a4_en', manualStyle, onClose }: InvoicePrintModalProps) {
  const { t } = useTranslation('sales');

  return (
    <SheetDialog
      isOpen={Boolean(invoiceId)}
      onClose={onClose}
      title={t('print.title')}
      subtitle={t('print.subtitle')}
      size="xl"
    >
      {invoiceId && <InvoicePdfBody key={`${invoiceId}-${initialTemplate}`} invoiceId={invoiceId} initialTemplate={initialTemplate} manualStyle={manualStyle} />}
    </SheetDialog>
  );
}
