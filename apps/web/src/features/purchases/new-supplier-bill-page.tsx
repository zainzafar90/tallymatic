import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { InlineReceiptPanel } from '../sales/inline-receipt-panel';
import { CASH_ACCOUNT_CODE, resolvePayAccount } from '../sales/payment-method-account';
import { NewSupplierBillHeaderFields } from './new-supplier-bill-header-fields';
import { useCreateSupplierBillMutation, usePurchasesOverview } from './purchases.queries';
import type { PurchaseOrderDto } from './purchases.types';
import { SupplierBillLinesSection, type BillExpRow, type BillProdRow } from './supplier-bill-lines-section';
import { hasPartialBillRows } from './supplier-bill-row-validation';
import { apiErrorMessage } from '../../app/api-error-message';

export interface NewSupplierBillPageProps {
  onNavigate: NavigateFn;
  initialPoId?: string;
}

function buildRowsFromPo(po: PurchaseOrderDto): BillProdRow[] {
  const openLines = po.lines.filter((l) => l.qtyOrdered > l.qtyBilled);
  const src = openLines.length > 0 ? openLines : po.lines;

  return src.map((l, idx) => ({
    key: `po-${po.id}-${idx}`,
    productId: l.productId,
    qty: String(Math.max(1, l.qtyOrdered - l.qtyBilled)),
    unitCost: String(l.unitCost),
    taxRatePct: '0',
    lotCode: '',
    warrantyDays: '90',
    shelfExpiryDate: '',
  }));
}

export function NewSupplierBillPage({ onNavigate, initialPoId }: NewSupplierBillPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const ovQuery = usePurchasesOverview();
  const createMut = useCreateSupplierBillMutation();

  const [supplierId, setSupplierId] = useState('');
  const [sourcePoId, setSourcePoId] = useState(initialPoId ?? '');
  const [allowOverbilling, setAllowOverbilling] = useState(false);
  const [billDate, setBillDate] = useState(() => todayPktIsoDate());
  const [dueDate, setDueDate] = useState('');
  const [reference, setReference] = useState('');
  const [prodRows, setProdRows] = useState<BillProdRow[]>([
    { key: 'p-1', productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', shelfExpiryDate: '' },
  ]);
  const [expRows, setExpRows] = useState<BillExpRow[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payBank, setPayBank] = useState('');
  const [payMode, setPayMode] = useState('cash');
  const poPrefilledRef = useRef(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    if (!initialPoId || poPrefilledRef.current || !ovQuery.data) {
      return;
    }

    const po = ovQuery.data.purchaseOrders.find((o) => o.id === initialPoId);

    if (po) {
      poPrefilledRef.current = true;
      setSupplierId(po.supplierId);
      setSourcePoId(po.id);
      setReference(po.poNumber);
      setProdRows(buildRowsFromPo(po));
    }
  }, [initialPoId, ovQuery.data]);

  if (ovQuery.isPending || !ovQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('newBill.loading')}</div>;
  }

  const data = ovQuery.data;
  const expAccounts = data.expenseAccounts ?? [{ id: 'default', code: '710101', name: 'Shop Rent & Utilities' }];
  const openPos = data.purchaseOrders.filter(
    (po) => po.supplierId === supplierId && (po.status === 'approved' || po.status === 'partially_fulfilled')
  );

  function handleSelectPo(nextPoId: string) {
    setSourcePoId(nextPoId);
    const po = openPos.find((o) => o.id === nextPoId);

    if (po) {
      setProdRows(buildRowsFromPo(po));
      setReference((prev) => prev || po.poNumber);
    }
  }

  const prodTotal = prodRows.reduce((s, r) => {
    const net = (Number(r.qty) || 0) * (Number(r.unitCost) || 0);

    return s + net + net * ((Number(r.taxRatePct) || 0) / 100);
  }, 0);
  const expTotal = expRows.reduce((s, r) => {
    const net = Number(r.amount) || 0;

    return s + net + net * ((Number(r.taxRatePct) || 0) / 100);
  }, 0);

  const { formProps, postButtonProps } = usePostingForm(() => void handlePost());

  async function handlePost() {
    const validProds = prodRows.filter((r) => r.productId && Number(r.qty) > 0 && Number(r.unitCost) > 0);
    const validExps = expRows.filter((r) => r.accountCode && r.description.trim() && Number(r.amount) > 0);

    if (!supplierId) {
      toast.error(t('newBill.selectSupplier'));

      return;
    }

    if (hasPartialBillRows(prodRows, expRows)) {
      toast.error(t('newBill.rowValidation'));

      return;
    }

    if (validProds.length + validExps.length === 0) {
      toast.error(t('newBill.validation'));

      return;
    }

    const paidNow = payOpen && Number(payAmount) > 0 ? payAmount.trim() : '';
    const payAccount = resolvePayAccount(payMode, payBank);

    if (paidNow && !payAccount) {
      toast.error(t('payment.selectBank'));

      return;
    }

    try {
      const res = await createMut.mutateAsync({
        supplierId, sourcePoId: sourcePoId || undefined, allowOverbilling,
        billDate, dueDate: dueDate || undefined, reference: reference.trim() || undefined, idempotencyKey: idemKeyRef.current,
        inlinePayment: paidNow
          ? { amountMajor: paidNow, paymentMode: payMode as 'cash' | 'bank_transfer' | 'cheque', bankAccountCode: payAccount }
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

      idemKeyRef.current = crypto.randomUUID();
      toast.success(t(paidNow ? 'newBill.postedWithPayment' : 'newBill.posted', { number: res.bill.billNumber }));
      onNavigate('purchases');
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <form {...formProps} className="space-y-5">
      <SectionHeader
        title={t('newBill.title')}
        subtitle={t('newBill.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('purchases')}>
              <ArrowLeft className="size-3.5 rtl:rotate-180" /> {t('newBill.back')}
            </Button>
            <Button {...postButtonProps} size="xs" variant="primary" disabled={createMut.isPending}>
              {createMut.isPending ? t('common:states.posting') : t('actions.postBill')}
            </Button>
          </div>
        }
      />

      <NewSupplierBillHeaderFields
        suppliers={data.suppliers} openPos={openPos} currencyPrefix={currencyPrefix}
        supplierId={supplierId} sourcePoId={sourcePoId} billDate={billDate} dueDate={dueDate}
        reference={reference} allowOverbilling={allowOverbilling}
        onSupplierChange={(id) => {
          setSupplierId(id);
          setSourcePoId('');
        }}
        onSelectPo={handleSelectPo} onBillDateChange={setBillDate} onDueDateChange={setDueDate}
        onReferenceChange={setReference} onOverbillingChange={setAllowOverbilling}
      />

      <SupplierBillLinesSection
        products={data.products} expAccounts={expAccounts} prodRows={prodRows} expRows={expRows}
        prodTotal={prodTotal} expTotal={expTotal} currencyPrefix={currencyPrefix}
        onAddProd={() => setProdRows((p) => [...p, { key: `p-${Date.now()}`, productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', shelfExpiryDate: '' }])}
        onUpdateProd={(idx, patch) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveProd={(idx) => setProdRows((p) => p.filter((_, i) => i !== idx))}
        onAddExp={() => setExpRows((p) => [...p, { key: `e-${Date.now()}`, accountCode: '', description: '', amount: '', taxRatePct: '0' }])}
        onUpdateExp={(idx, patch) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveExp={(idx) => setExpRows((p) => p.filter((_, i) => i !== idx))}
      />

      <InlineReceiptPanel
        isOpen={payOpen} onToggle={() => setPayOpen((v) => !v)} bankAccounts={data.bankAccounts}
        activeBank={payBank} cashAccountCode={CASH_ACCOUNT_CODE} mode={payMode} amount={payAmount}
        estimatedTotal={prodTotal + expTotal} currencyPrefix={currencyPrefix}
        title={t('newBill.paymentPanel')} direction="pay"
        onChangeBank={setPayBank} onChangeMode={setPayMode} onChangeAmount={setPayAmount}
      />
    </form>
  );
}
