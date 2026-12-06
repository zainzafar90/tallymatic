import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import {
  InvoiceA4Template,
  InvoiceJournalFifoTemplate,
  InvoiceMiniTemplate,
  InvoiceUrduTemplate,
  type PrintTemplateKind,
} from './invoice-print-views';
import { useSalesInvoiceDetail } from './sales-register.queries';

export interface InvoicePrintModalProps {
  invoiceId: string | null;
  initialTemplate?: PrintTemplateKind;
  onClose: () => void;
}

const TEMPLATES: Array<{ id: PrintTemplateKind; label: string }> = [
  { id: 'mini', label: 'Mini (80mm)' },
  { id: 'urdu', label: 'Urdu RTL' },
  { id: 'a4_en', label: 'A4 English' },
  { id: 'journal_fifo', label: 'Journal & FIFO' },
  { id: 'delivery_note', label: 'Delivery Note' },
];

export function InvoicePrintModal({ invoiceId, initialTemplate = 'mini', onClose }: InvoicePrintModalProps) {
  const [template, setTemplate] = useState<PrintTemplateKind>(initialTemplate);
  const detailQuery = useSalesInvoiceDetail(invoiceId);

  useEffect(() => {
    setTemplate(initialTemplate);
  }, [initialTemplate, invoiceId]);

  const data = detailQuery.data;

  return (
    <SheetDialog
      isOpen={Boolean(invoiceId)}
      onClose={onClose}
      title={data ? `Print Voucher — ${data.invoice.invoiceNumber}` : 'Loading voucher...'}
      size="lg"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATES.map((tpl) => (
              <Button
                key={tpl.id}
                size="xs"
                variant={template === tpl.id ? 'dark' : 'outline'}
                onClick={() => setTemplate(tpl.id)}
              >
                {tpl.label}
              </Button>
            ))}
          </div>
          <Button size="xs" variant="dark" onClick={() => window.print()} disabled={!data}>
            <Printer className="size-3.5" /> Print / Save PDF
          </Button>
        </div>

        {detailQuery.isPending && <div className="py-10 text-center text-sm text-zinc-500">Loading document lines & journal trace...</div>}
        {detailQuery.isError && (
          <div className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">
            {(detailQuery.error as Error).message}
          </div>
        )}

        {data && (
          <div className="overflow-x-auto rounded-xl bg-zinc-100/80 p-4 dark:bg-zinc-950/60 print:bg-white print:p-0">
            {template === 'mini' && <InvoiceMiniTemplate data={data} />}
            {template === 'urdu' && <InvoiceUrduTemplate data={data} />}
            {template === 'a4_en' && <InvoiceA4Template data={data} />}
            {template === 'delivery_note' && <InvoiceA4Template data={data} deliveryOnly />}
            {template === 'journal_fifo' && <InvoiceJournalFifoTemplate data={data} />}
          </div>
        )}
      </div>
    </SheetDialog>
  );
}
