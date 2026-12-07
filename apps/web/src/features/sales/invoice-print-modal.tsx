import { useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useSalesInvoiceDetail } from './sales-register.queries';

export type PrintTemplateKind = 'mini' | 'urdu' | 'a4_en' | 'journal_fifo' | 'delivery_note';

export interface InvoicePrintModalProps {
  invoiceId: string | null;
  initialTemplate?: PrintTemplateKind;
  onClose: () => void;
}

const TEMPLATES: Array<{ id: PrintTemplateKind; apiTemplate: string; label: string; costOnly?: boolean }> = [
  { id: 'a4_en', apiTemplate: 'a4', label: 'A4 English' },
  { id: 'mini', apiTemplate: 'mini80mm', label: '80mm Thermal' },
  { id: 'urdu', apiTemplate: 'urdu', label: 'Bilingual / Urdu' },
  { id: 'delivery_note', apiTemplate: 'delivery_note', label: 'Delivery Note' },
  { id: 'journal_fifo', apiTemplate: 'journal_fifo', label: 'Journal & FIFO', costOnly: true },
];

function InvoicePdfBody({ invoiceId, initialTemplate }: { invoiceId: string; initialTemplate: PrintTemplateKind }) {
  const [template, setTemplate] = useState<PrintTemplateKind>(initialTemplate);
  const detailQuery = useSalesInvoiceDetail(invoiceId);
  const data = detailQuery.data;
  const hideCost = Boolean((data as { hideCostAndMargin?: boolean } | undefined)?.hideCostAndMargin);
  const availableTemplates = TEMPLATES.filter((t) => !t.costOnly || !hideCost);
  const activeTpl = availableTemplates.find((t) => t.id === template) ?? availableTemplates[0];
  const apiTpl = activeTpl ? activeTpl.apiTemplate : 'a4';
  const pdfUrl = `/api/sales/invoices/${encodeURIComponent(invoiceId)}/pdf?template=${apiTpl}`;
  const summary = data
    ? [
        `${data.org.name} — ${data.invoice.docType === 'SC' ? 'Credit Note' : 'Invoice'} ${data.invoice.invoiceNumber}`,
        `Date: ${data.invoice.invoiceDate} | Party: ${data.customer.name}`,
        `Total: ${formatCurrency(data.invoice.total, data.org.currency)} | Balance Due: ${formatCurrency(data.invoice.balanceDue, data.org.currency)}`,
        data.customer.liveKhataToken ? `Live Statement: ${window.location.origin}/khata/${encodeURIComponent(data.customer.liveKhataToken)}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {availableTemplates.map((tpl) => (
          <Button
            key={tpl.id}
            size="xs"
            variant={activeTpl?.id === tpl.id ? 'dark' : 'outline'}
            onClick={() => setTemplate(tpl.id)}
          >
            {tpl.label}
          </Button>
        ))}
      </div>

      <PdfDocumentViewer
        pdfUrl={pdfUrl}
        filename={data?.invoice.invoiceNumber ?? 'sales-invoice'}
        sharePhone={data?.customer.phone}
        shareSummary={summary}
      />
    </div>
  );
}

export function InvoicePrintModal({ invoiceId, initialTemplate = 'a4_en', onClose }: InvoicePrintModalProps) {
  return (
    <SheetDialog
      isOpen={Boolean(invoiceId)}
      onClose={onClose}
      title="PDF Voucher Preview"
      subtitle="Server-generated vector PDF with your live Company Profile letterhead and FBR fiscal metadata."
      size="lg"
    >
      {invoiceId && <InvoicePdfBody key={`${invoiceId}-${initialTemplate}`} invoiceId={invoiceId} initialTemplate={initialTemplate} />}
    </SheetDialog>
  );
}
