import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import type { SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import type { PostedInvoice } from './invoice-post-save';
import { buildInlineReceipt, buildInvoiceLines, checkInvoicePost } from './invoice-post-payload';
import { toPriceListOverride } from './sales-preview.api';
import { useCreateFullInvoiceMutation } from './sales-register.queries';
import type { Settlement } from './settlement-plan';

export interface InvoicePostDraft {
  customerId: string;
  hdr: { invoiceDate: string; dueDate: string; reference: string; salespersonId: string; notes: string; priceListId: string };
  lines: SalesDraftLine[];
  settlement: Settlement;
  receipt: { amount: string; bank: string; mode: string };
  overrideCreditLimit: boolean;
  total: number;
  totalIsStale: boolean;
  partyName: string;
  phone: string;
}

export interface InvoicePostHandlers {
  onSaveAndNew: () => void;
  onPosted: (posted: PostedInvoice) => void;
}

export function useInvoicePost(draft: InvoicePostDraft, idemKeyRef: MutableRefObject<string>, handlers: InvoicePostHandlers) {
  const { t } = useTranslation('sales');
  const createMut = useCreateFullInvoiceMutation();

  async function post(after: 'sheet' | 'new') {
    const check = checkInvoicePost({
      customerId: draft.customerId, lines: draft.lines, settlement: draft.settlement,
      receipt: draft.receipt, total: draft.total, totalIsStale: draft.totalIsStale,
    });

    if (!check.ok) {
      toast.error(t(check.errorKey));

      return;
    }

    const { hdr } = draft;

    try {
      const res = await createMut.mutateAsync({
        customerId: draft.customerId, priceListId: toPriceListOverride(hdr.priceListId),
        invoiceDate: hdr.invoiceDate, dueDate: hdr.dueDate || undefined,
        reference: hdr.reference.trim() || undefined, notes: hdr.notes.trim() || undefined,
        salespersonId: hdr.salespersonId || undefined, overrideCreditLimit: draft.overrideCreditLimit,
        idempotencyKey: idemKeyRef.current,
        inlineReceipt: buildInlineReceipt(check.plan, hdr.notes),
        lines: buildInvoiceLines(draft.lines),
      });
      const toastKey = check.plan.kind === 'pay' ? 'newInvoice.toast.postedWithReceipt' : 'newInvoice.toast.posted';

      toast.success(t(toastKey, { invoiceNumber: res.invoiceNumber }));
      idemKeyRef.current = crypto.randomUUID();

      if (after === 'new') {
        handlers.onSaveAndNew();

        return;
      }

      handlers.onPosted({ id: res.invoiceId, number: res.invoiceNumber, total: draft.total, partyName: draft.partyName, phone: draft.phone });
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return { post, isPending: createMut.isPending };
}
