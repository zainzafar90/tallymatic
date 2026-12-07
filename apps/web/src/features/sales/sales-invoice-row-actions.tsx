import { ChevronDown, Printer } from 'lucide-react';
import { Button } from '../../components/ui/button';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PrintTemplateKind } from './invoice-print-modal';

const PRINT_OPTIONS: Array<{ label: string; tpl: PrintTemplateKind }> = [
  { label: 'Print Mini (80mm)', tpl: 'mini' },
  { label: 'Print Urdu RTL', tpl: 'urdu' },
  { label: 'Print A4 English', tpl: 'a4_en' },
  { label: 'Journal & FIFO Layers', tpl: 'journal_fifo' },
  { label: 'Delivery Note', tpl: 'delivery_note' },
];

interface SalesInvoiceRowActionsProps {
  invoice: {
    id: string;
    docType: string;
    invoiceNumber: string;
    invoiceDate: string;
    status: string;
    paid: number;
    credited: number;
  };
  isOpen: boolean;
  defaultTpl: PrintTemplateKind;
  onToggle: () => void;
  onPrint: (tpl: PrintTemplateKind) => void;
  onRecordReceipt: () => void;
  onVoid: (target: VoidDocumentTarget) => void;
}

export function SalesInvoiceRowActions({
  invoice,
  isOpen,
  defaultTpl,
  onToggle,
  onPrint,
  onRecordReceipt,
  onVoid,
}: SalesInvoiceRowActionsProps) {
  const canVoid = invoice.docType === 'SI' && invoice.status === 'approved' && invoice.paid === 0 && invoice.credited === 0;

  return (
    <td className="relative px-4 py-3 text-end">
      <div className="inline-flex items-center gap-1">
        <Button size="xs" variant="outline" onClick={() => onPrint(defaultTpl)}>
          <Printer className="size-3" /> Print
        </Button>
        <Button size="xs" variant="outline" onClick={onToggle}>
          Actions <ChevronDown className="size-3" />
        </Button>
      </div>
      {isOpen && (
        <div className="absolute end-4 top-11 z-30 w-48 rounded-xl border border-zinc-950/10 bg-white p-1.5 text-start shadow-xl dark:border-white/10 dark:bg-zinc-900">
          {PRINT_OPTIONS.map((opt) => (
            <button
              key={opt.tpl}
              type="button"
              onClick={() => onPrint(opt.tpl)}
              className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-xs text-zinc-700 hover:bg-zinc-950/5 dark:text-zinc-200 dark:hover:bg-white/10"
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onRecordReceipt}
            className="mt-1 block w-full cursor-pointer border-t border-zinc-950/10 px-2.5 pt-2 pb-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-white/10 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
          >
            Record Receipt →
          </button>
          {canVoid && (
            <button
              type="button"
              onClick={() =>
                onVoid({
                  title: `Void Invoice ${invoice.invoiceNumber}`,
                  endpoint: `/api/sales/invoices/${encodeURIComponent(invoice.id)}/void`,
                  voucherNo: invoice.invoiceNumber,
                  defaultDate: invoice.invoiceDate,
                })
              }
              className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
            >
              Void Invoice
            </button>
          )}
        </div>
      )}
    </td>
  );
}
