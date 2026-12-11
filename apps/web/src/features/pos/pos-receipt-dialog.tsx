import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { CheckCircle2, Download, Loader2, Printer, X } from 'lucide-react';
import type { FocusEvent, KeyboardEvent, MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { BranchOption } from '../../app/active-branch';
import { Button } from '../../components/ui/button';
import type { PosReceiptDto } from './pos.api';
import { PosReceiptPreview } from './pos-receipt-preview';
import { usePosReceiptPdf } from './use-pos-receipt-pdf';

export type PosReceiptMode = 'sale' | 'reprint';

export interface PosReceiptDialogProps {
  orgName: string;
  branches: BranchOption[];
  receipt: PosReceiptDto | null;
  mode: PosReceiptMode;
  onClose: () => void;
}

/* Backdrop clicks must not discard the receipt */
function ignoreOutsideClick() {}

/* Touch devices and blank clicks focus the dialog root */
function passFocusToPrimary(event: FocusEvent<HTMLDivElement>) {
  if (event.target === event.currentTarget) {
    event.currentTarget.querySelector<HTMLButtonElement>('[data-pos-new-sale="true"]')?.focus();
  }
}

function keepFocusInPanel(event: MouseEvent<HTMLDivElement>) {
  if (event.target === event.currentTarget) {
    event.preventDefault();
  }
}

export function PosReceiptDialog({ orgName, branches, receipt, mode, onClose }: PosReceiptDialogProps) {
  const branch = branches.find((b) => b.id === receipt?.branchId) ?? null;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <Dialog open={Boolean(receipt)} onClose={ignoreOutsideClick} onKeyDown={handleKeyDown} onFocus={passFocusToPrimary} className="relative z-50">
      <DialogBackdrop className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[1px] dark:bg-black/65" />
      <div onMouseDown={keepFocusInPanel} className="fixed inset-0 z-10 flex items-center justify-center p-4">
        {receipt && <PosReceiptDialogPanel orgName={orgName} branch={branch} receipt={receipt} mode={mode} onClose={onClose} />}
      </div>
    </Dialog>
  );
}

interface PosReceiptDialogPanelProps {
  orgName: string;
  branch: BranchOption | null;
  receipt: PosReceiptDto;
  mode: PosReceiptMode;
  onClose: () => void;
}

function PosReceiptDialogPanel({ orgName, branch, receipt, mode, onClose }: PosReceiptDialogPanelProps) {
  const { t } = useTranslation(['pos', 'ui']);
  const pdf = usePosReceiptPdf(receipt);

  return (
    <DialogPanel
      data-pos-receipt-dialog="true"
      className="flex max-h-full w-full max-w-sm flex-col rounded-2xl bg-white shadow-2xl ring-1 ring-zinc-950/10 dark:bg-zinc-900 dark:ring-white/10"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-950/10 px-4 py-3 dark:border-white/10">
        <DialogTitle className="flex min-w-0 items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-white">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="truncate">{mode === 'sale' ? t('pos:receipt.saleComplete') : t('pos:receipt.lastReceipt')}</span>
        </DialogTitle>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('ui:sheet.closeDialog')}
          className="-me-1 cursor-pointer rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        <PosReceiptPreview orgName={orgName} branch={branch} receipt={receipt} />
      </div>

      <div className="shrink-0 space-y-2 border-t border-zinc-950/10 p-3 dark:border-white/10">
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={pdf.pending !== null} onClick={pdf.print}>
            {pdf.pending === 'print' ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            <span>{t('pos:receipt.print')}</span>
          </Button>
          <Button variant="outline" disabled={pdf.pending !== null} onClick={pdf.download}>
            {pdf.pending === 'download' ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            <span>{t('pos:receipt.pdfButton')}</span>
          </Button>
        </div>
        <Button
          variant="primary"
          data-autofocus
          data-pos-new-sale="true"
          onClick={onClose}
          className="h-12 w-full text-base font-bold"
        >
          {mode === 'sale' ? t('pos:receipt.newSale') : t('pos:receipt.done')}
        </Button>
      </div>
    </DialogPanel>
  );
}
