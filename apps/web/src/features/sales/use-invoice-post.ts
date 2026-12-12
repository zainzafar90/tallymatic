import type { MutableRefObject } from 'react';
import type { DocumentDraftRef } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { beginWorkflow } from '../../app/workflow-events';
import type { SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import type { PostedInvoice } from './invoice-post-save';
import { buildInvoiceLines, checkInvoicePost, type ReceiptDraft } from './invoice-post-payload';
import { toPriceListOverride } from './sales-preview.api';
import { useCreateFullInvoiceMutation } from './sales-register.queries';
import type { Settlement } from './settlement-plan';

export interface InvoicePostDraft {
  draft?: DocumentDraftRef;
  customerId: string;
  hdr: { invoiceDate: string; dueDate: string; reference: string; salespersonId: string; notes: string; priceListId: string };
  lines: SalesDraftLine[];
  settlement: Settlement;
  receipts: ReceiptDraft[];
  overrideCreditLimit: boolean;
  total: number;
  expectedTotalMinor?: string;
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
    const finish = beginWorkflow({ workflow: 'sales_invoice' });
    const check = checkInvoicePost({
      customerId: draft.customerId, lines: draft.lines, settlement: draft.settlement,
      receipts: draft.receipts, expectedTotalMinor: draft.expectedTotalMinor,
    });

    if (!check.ok) {
      finish('blocked');
      toast.error(t(check.errorKey));

      return;
    }

    const { hdr } = draft;

    try {
      const res = await createMut.mutateAsync({
        customerId: draft.customerId, priceListId: toPriceListOverride(hdr.priceListId),
        expectedTotalMinor: check.expectedTotalMinor,
        invoiceDate: hdr.invoiceDate, dueDate: hdr.dueDate || undefined,
        reference: hdr.reference.trim() || undefined, notes: hdr.notes.trim() || undefined,
        salespersonId: hdr.salespersonId || undefined, overrideCreditLimit: draft.overrideCreditLimit,
        idempotencyKey: idemKeyRef.current,
        draft: draft.draft,
        inlineReceipt: check.payments.length === 1 ? check.payments[0] : undefined,
        inlineReceipts: check.payments.length > 1 ? check.payments : undefined,
        lines: buildInvoiceLines(draft.lines),
      });
      const toastKey = check.payments.length > 0 ? 'newInvoice.toast.postedWithReceipt' : 'newInvoice.toast.posted';

      finish('success');
      toast.success(t(toastKey, { invoiceNumber: res.invoiceNumber }));
      idemKeyRef.current = crypto.randomUUID();

      if (after === 'new') {
        handlers.onSaveAndNew();

        return;
      }

      handlers.onPosted({ id: res.invoiceId, number: res.invoiceNumber, total: draft.total, partyName: draft.partyName, phone: draft.phone });
    } catch (err) {
      finish('failure');
      toast.error(apiErrorMessage(err));
    }
  }

  return { post, isPending: createMut.isPending };
}
