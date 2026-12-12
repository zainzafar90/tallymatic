import type { DocumentDraftRef } from '@tezaccount/shared';
import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { planSettlement, type Settlement } from '../sales/settlement-plan';
import type { PurchasesSupplierDto } from './purchases.types';
import type { PostedBill } from './bill-post-save';
import { useCreateSupplierBillMutation } from './purchases.queries';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';
import { hasPartialBillRows } from './supplier-bill-row-validation';

export interface BillPostDraft {
  draft?: DocumentDraftRef;
  supplierId: string;
  sourcePoId: string;
  allowOverbilling: boolean;
  billDate: string;
  dueDate: string;
  reference: string;
  notes: string;
  currencyCode: string;
  exchangeRate: string;
  shipmentRef: string;
  prodRows: BillProdRow[];
  expRows: BillExpRow[];
  settlement: Settlement;
  payment: { amount: string; bank: string; mode: string };
  total: number;
  suppliers: PurchasesSupplierDto[];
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
    const validExps = draft.expRows.filter((r) => {
      const role = r.lineRole ?? 'expense';

      if (role === 'landed_cost_clearing') {
        return Boolean(r.description.trim() && Number(r.amount) > 0);
      }

      if (role === 'fixed_asset') {
        const wdvValid = r.depreciationMethod !== 'wdv' || (Number(r.wdvRatePct) > 0 && Number(r.wdvRatePct) <= 100);

        return Boolean(r.accountCode && r.description.trim() && Number(r.amount) > 0 && r.assetCode?.trim() && wdvValid);
      }

      return Boolean(r.accountCode && r.description.trim() && Number(r.amount) > 0);
    });
    const plan = planSettlement({ settlement: draft.settlement, typedAmount: draft.payment.amount, total: draft.total, mode: draft.payment.mode, bank: draft.payment.bank });
    const errorKey = billPostError(draft, validProds.length + validExps.length, plan.kind === 'missing-bank');

    if (errorKey) {
      toast.error(t(errorKey));

      return;
    }

    try {
      const isForeign = draft.currencyCode !== 'PKR';
      const trimmedNotes = draft.notes.trim() || undefined;
      const res = await createMut.mutateAsync({
        supplierId: draft.supplierId, sourcePoId: draft.sourcePoId || undefined, allowOverbilling: draft.allowOverbilling,
        billDate: draft.billDate, dueDate: draft.dueDate || undefined, reference: draft.reference.trim() || undefined,
        notes: trimmedNotes,
        currencyCode: isForeign ? draft.currencyCode : undefined,
        exchangeRate: isForeign && draft.exchangeRate.trim() ? draft.exchangeRate.trim() : undefined,
        shipmentRef: draft.shipmentRef.trim() || undefined,
        idempotencyKey: idemKeyRef.current, draft: draft.draft,
        inlinePayment: plan.kind === 'pay'
          ? {
              amountMajor: plan.amountMajor,
              exchangeRate: isForeign && draft.exchangeRate.trim() ? draft.exchangeRate.trim() : undefined,
              paymentMode: plan.paymentMode as 'cash' | 'bank_transfer' | 'cheque',
              bankAccountCode: plan.accountCode,
              notes: trimmedNotes,
            }
          : undefined,
        lines: validProds.map((r) => ({
          productId: r.productId, qty: Number(r.qty), unitCostMajor: r.unitCost,
          serialNumber: r.serialNumber?.trim() || undefined,
          taxRatePct: Number(r.taxRatePct) || 0, lotCode: r.lotCode.trim() || undefined,
          shelfExpiryDate: r.shelfExpiryDate?.trim() || undefined,
          supplierWarrantyDays: r.warrantyDays.trim() === '' ? undefined : Number(r.warrantyDays),
        })),
        expenseLines: validExps.map((r) => {
          const role = r.lineRole ?? 'expense';

          return {
            accountCode: role === 'landed_cost_clearing' ? undefined : r.accountCode,
            lineRole: role,
            description: r.description.trim(),
            shipmentRef: draft.shipmentRef.trim() || undefined,
            amountMajor: r.amount,
            taxRatePct: Number(r.taxRatePct) || 0,
            assetMeta: role === 'fixed_asset'
              ? {
                  assetCode: (r.assetCode ?? '').trim(),
                  name: r.description.trim(),
                  category: r.assetCategory ?? 'Equipment',
                  usefulLifeMonths: Number(r.usefulLifeMonths ?? '60'),
                  depreciationMethod: r.depreciationMethod ?? 'slm',
                  wdvRatePct: r.depreciationMethod === 'wdv' ? Number(r.wdvRatePct) : 0,
                  depreciationStartPolicy: 'full_month' as const,
                }
              : undefined,
          };
        }),
      });

      toast.success(t(plan.kind === 'pay' ? 'newBill.postedWithPayment' : 'newBill.posted', { number: res.bill.billNumber }));
      idemKeyRef.current = crypto.randomUUID();

      if (after === 'new') {
        handlers.onSaveAndNew();

        return;
      }

      const supplier = draft.suppliers.find(s => s.id === draft.supplierId);

      handlers.onPosted({ id: res.bill.id, number: res.bill.billNumber, total: draft.total, partyName: supplier?.businessName ?? '', phone: supplier?.phone ?? '' });
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return { post, isPending: createMut.isPending };
}
