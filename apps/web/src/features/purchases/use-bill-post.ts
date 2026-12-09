import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { planSettlement, type Settlement } from '../sales/settlement-plan';
import type { PostedBill } from './bill-post-save';
import { useCreateSupplierBillMutation } from './purchases.queries';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';
import { hasPartialBillRows } from './supplier-bill-row-validation';

export interface BillPostDraft {
  supplierId: string;
  sourcePoId: string;
  allowOverbilling: boolean;
  billDate: string;
  dueDate: string;
  reference: string;
  prodRows: BillProdRow[];
  expRows: BillExpRow[];
  settlement: Settlement;
  payment: { amount: string; bank: string; mode: string };
  total: number;
  supplierOf: (id: string) => { name: string; phone: string };
}

export interface BillPostHandlers {
  onSaveAndNew: () => void;
  onPosted: (posted: PostedBill) => void;
}

type BillPostErrorKey = 'newBill.selectSupplier' | 'newBill.rowValidation' | 'newBill.validation' | 'payment.selectBank';

function billPostError(draft: BillPostDraft, validCount: number, bankMissing: boolean): BillPostErrorKey | null {
  if (!draft.supplierId) {
    return 'newBill.selectSupplier';
  }

  if (hasPartialBillRows(draft.prodRows, draft.expRows)) {
    return 'newBill.rowValidation';
  }

  if (validCount === 0) {
    return 'newBill.validation';
  }

  return bankMissing ? 'payment.selectBank' : null;
}

export function useBillPost(draft: BillPostDraft, idemKeyRef: MutableRefObject<string>, handlers: BillPostHandlers) {
  const { t } = useTranslation(['purchases', 'common']);
  const createMut = useCreateSupplierBillMutation();

  async function post(after: 'sheet' | 'new') {
    const validProds = draft.prodRows.filter((r) => r.productId && Number(r.qty) > 0 && Number(r.unitCost) > 0);
    const validExps = draft.expRows.filter((r) => r.accountCode && r.description.trim() && Number(r.amount) > 0);
    const plan = planSettlement({ settlement: draft.settlement, typedAmount: draft.payment.amount, total: draft.total, mode: draft.payment.mode, bank: draft.payment.bank });
    const errorKey = billPostError(draft, validProds.length + validExps.length, plan.kind === 'missing-bank');

    if (errorKey) {
      toast.error(t(errorKey));

      return;
    }

    try {
      const res = await createMut.mutateAsync({
        supplierId: draft.supplierId, sourcePoId: draft.sourcePoId || undefined, allowOverbilling: draft.allowOverbilling,
        billDate: draft.billDate, dueDate: draft.dueDate || undefined, reference: draft.reference.trim() || undefined,
        idempotencyKey: idemKeyRef.current,
        inlinePayment: plan.kind === 'pay'
          ? { amountMajor: plan.amountMajor, paymentMode: plan.paymentMode as 'cash' | 'bank_transfer' | 'cheque', bankAccountCode: plan.accountCode }
          : undefined,
        lines: validProds.map((r) => ({
          productId: r.productId, qty: Number(r.qty), unitCostMajor: r.unitCost,
          taxRatePct: Number(r.taxRatePct) || 0, lotCode: r.lotCode.trim() || undefined,
          shelfExpiryDate: r.shelfExpiryDate?.trim() || undefined,
          supplierWarrantyDays: r.warrantyDays.trim() === '' ? undefined : Number(r.warrantyDays),
        })),
        expenseLines: validExps.map((r) => ({
          accountCode: r.accountCode, description: r.description.trim(), amountMajor: r.amount, taxRatePct: Number(r.taxRatePct) || 0,
        })),
      });

      toast.success(t(plan.kind === 'pay' ? 'newBill.postedWithPayment' : 'newBill.posted', { number: res.bill.billNumber }));
      idemKeyRef.current = crypto.randomUUID();

      if (after === 'new') {
        handlers.onSaveAndNew();

        return;
      }

      const supplier = draft.supplierOf(draft.supplierId);

      handlers.onPosted({ id: res.bill.id, number: res.bill.billNumber, total: draft.total, partyName: supplier.name, phone: supplier.phone });
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return { post, isPending: createMut.isPending };
}
