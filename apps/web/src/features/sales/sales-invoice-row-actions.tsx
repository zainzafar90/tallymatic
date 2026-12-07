import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDown, Printer } from 'lucide-react';
import { Button } from '../../components/ui/button';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PrintTemplateKind } from './invoice-print-modal';

const PRINT_OPTIONS: Array<{ label: string; tpl: PrintTemplateKind }> = [
  { label: 'Print Mini Slip (80mm)', tpl: 'mini' },
  { label: 'Print Urdu Invoice', tpl: 'urdu' },
  { label: 'Print A4 English', tpl: 'a4_en' },
  { label: 'Accounting & Stock Cost Breakdown', tpl: 'journal_fifo' },
  { label: 'Delivery Note', tpl: 'delivery_note' },
];

export interface SalesInvoiceRowActionsProps {
  invoice: {
    id: string;
    docType: string;
    invoiceNumber: string;
    invoiceDate: string;
    status: string;
    total: number;
    paid: number;
    credited: number;
    balanceDue: number;
  };
  defaultTpl: PrintTemplateKind;
  onPrint: (tpl: PrintTemplateKind) => void;
  onRecordReceipt: () => void;
  onDuplicate: () => void;
  onIssueCredit: () => void;
  onOffsetCredit?: () => void;
  onVoid: (target: VoidDocumentTarget) => void;
}

export function SalesInvoiceRowActions({
  invoice,
  defaultTpl,
  onPrint,
  onRecordReceipt,
  onDuplicate,
  onIssueCredit,
  onOffsetCredit,
  onVoid,
}: SalesInvoiceRowActionsProps) {
  const canVoid = invoice.docType === 'SI' && invoice.status === 'approved' && invoice.paid === 0 && invoice.credited === 0;
  const canRecordReceipt = invoice.docType === 'SI' && invoice.status !== 'voided' && invoice.balanceDue > 0;
  const canIssueCredit = invoice.docType === 'SI' && invoice.status !== 'voided' && invoice.status !== 'draft';
  const canOffsetCredit = invoice.docType === 'SC' && invoice.status !== 'voided' && invoice.total - invoice.credited > 0.005;

  return (
    <td className="px-4 py-3 text-end">
      <div className="inline-flex items-center gap-1">
        <Button size="xs" variant="outline" onClick={() => onPrint(defaultTpl)}>
          <Printer className="size-3" /> Print
        </Button>

        <Menu>
          <MenuButton className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-sm font-semibold text-zinc-950 shadow-2xs hover:bg-zinc-950/[2.5%] sm:h-7 sm:text-xs dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10">
            <span>Actions</span>
            <ChevronDown className="size-3" />
          </MenuButton>

          <MenuItems
            transition
            anchor={{ to: 'bottom end', gap: 6, padding: 12 }}
            className="z-[60] w-56 origin-top-right rounded-xl border border-zinc-950/10 bg-white/95 p-1.5 text-start shadow-xl ring-1 ring-zinc-950/5 backdrop-blur-xl transition-[transform,opacity] duration-150 focus:outline-none data-closed:scale-95 data-closed:opacity-0 dark:border-white/10 dark:bg-zinc-900/95 dark:ring-white/10"
          >
            {PRINT_OPTIONS.map((opt) => (
              <MenuItem key={opt.tpl}>
                <button
                  type="button"
                  onClick={() => onPrint(opt.tpl)}
                  className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-start text-xs text-zinc-700 data-focus:bg-zinc-950/5 dark:text-zinc-200 dark:data-focus:bg-white/10"
                >
                  {opt.label}
                </button>
              </MenuItem>
            ))}

            {invoice.docType === 'SI' && (
              <MenuItem>
                <button
                  type="button"
                  onClick={onDuplicate}
                  className="mt-1 block w-full cursor-pointer border-t border-zinc-950/10 px-2.5 pt-2 pb-1.5 text-start text-xs font-medium text-zinc-800 data-focus:bg-zinc-950/5 dark:border-white/10 dark:text-zinc-200 dark:data-focus:bg-white/10"
                >
                  Duplicate Invoice
                </button>
              </MenuItem>
            )}

            {canRecordReceipt && (
              <MenuItem>
                <button
                  type="button"
                  onClick={onRecordReceipt}
                  className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-start text-xs font-semibold text-emerald-700 data-focus:bg-emerald-50 dark:text-emerald-400 dark:data-focus:bg-emerald-500/10"
                >
                  Record Receipt &rarr;
                </button>
              </MenuItem>
            )}

            {canIssueCredit && (
              <MenuItem>
                <button
                  type="button"
                  onClick={onIssueCredit}
                  className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-amber-700 data-focus:bg-amber-50 dark:text-amber-400 dark:data-focus:bg-amber-500/10"
                >
                  Issue Credit Note
                </button>
              </MenuItem>
            )}

            {canOffsetCredit && onOffsetCredit && (
              <MenuItem>
                <button
                  type="button"
                  onClick={onOffsetCredit}
                  className="mt-1 block w-full cursor-pointer border-t border-zinc-950/10 px-2.5 pt-2 pb-1.5 text-start text-xs font-semibold text-emerald-700 data-focus:bg-emerald-50 dark:border-white/10 dark:text-emerald-400 dark:data-focus:bg-emerald-500/10"
                >
                  Apply Credit to Invoice
                </button>
              </MenuItem>
            )}

            {canVoid && (
              <MenuItem>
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
                  className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-start text-xs font-semibold text-rose-600 data-focus:bg-rose-50 dark:text-rose-400 dark:data-focus:bg-rose-500/10"
                >
                  Void Invoice
                </button>
              </MenuItem>
            )}
          </MenuItems>
        </Menu>
      </div>
    </td>
  );
}
