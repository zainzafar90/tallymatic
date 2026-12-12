import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ArrowRight, ChevronDown, FileCheck2, Printer, RotateCcw, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StatusBadge } from '../../components/ui/status-badge';
import type { QuotationListRow } from './quotations.api';

export interface QuotationStatusMenuProps {
  row: QuotationListRow;
  busy?: boolean;
  onApprove: () => void;
  onConvert: () => void;
  onReject: () => void;
  onReopen: () => void;
  onPrintInvoice: (invoiceId: string) => void;
}

export function QuotationStatusMenu({
  row, busy = false, onApprove, onConvert, onReject, onReopen, onPrintInvoice,
}: QuotationStatusMenuProps) {
  const { t } = useTranslation('sales');

  if (row.status === 'invoiced' && row.convertedInvoiceId) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <StatusBadge status="invoiced" />
        <button
          type="button"
          onClick={() => onPrintInvoice(row.convertedInvoiceId ?? '')}
          title={t('quotations.actions.printInvoice')}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono-num text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400"
        >
          <Printer className="size-3" />
          <span>{row.convertedInvoiceNumber ?? t('print.invoice')}</span>
        </button>
      </div>
    );
  }

  if (row.status !== 'in_progress' && row.status !== 'accepted' && row.status !== 'rejected') {
    return <StatusBadge status={row.status} />;
  }

  return (
    <Menu as="div" className="relative inline-block">
      <MenuButton
        disabled={busy}
        className="inline-flex cursor-pointer items-center gap-1 rounded-md transition hover:opacity-85 disabled:opacity-50"
      >
        <StatusBadge status={row.status} />
        <ChevronDown className="size-3 text-zinc-400" />
      </MenuButton>

      <MenuItems
        anchor="bottom start"
        className="z-40 mt-1 w-48 rounded-xl border border-zinc-950/10 bg-white p-1 shadow-lg focus:outline-none dark:border-white/10 dark:bg-zinc-900"
      >
        {(row.status === 'in_progress' || row.status === 'accepted') && (
          <>
            <MenuItem>
              <button
                type="button"
                onClick={onApprove}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs font-medium text-emerald-700 data-focus:bg-emerald-500/10 dark:text-emerald-400"
              >
                <FileCheck2 className="size-3.5" />
                <span>{t('quotations.actions.approveToInvoice')}</span>
              </button>
            </MenuItem>
            <MenuItem>
              <button
                type="button"
                onClick={onConvert}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs text-zinc-700 data-focus:bg-zinc-100 dark:text-zinc-200 dark:data-focus:bg-white/10"
              >
                <ArrowRight className="size-3.5" />
                <span>{t('pipeline.convertToOrder')}</span>
              </button>
            </MenuItem>
            {row.status === 'in_progress' && <MenuItem>
              <button
                type="button"
                onClick={onReject}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs text-rose-600 data-focus:bg-rose-500/10 dark:text-rose-400"
              >
                <XCircle className="size-3.5" />
                <span>{t('quotations.actions.reject')}</span>
              </button>
            </MenuItem>}
          </>
        )}

        {row.status === 'rejected' && (
          <MenuItem>
            <button
              type="button"
              onClick={onReopen}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs font-medium text-sky-700 data-focus:bg-sky-500/10 dark:text-sky-400"
            >
              <RotateCcw className="size-3.5" />
              <span>{t('quotations.actions.reopen')}</span>
            </button>
          </MenuItem>
        )}
      </MenuItems>
    </Menu>
  );
}
