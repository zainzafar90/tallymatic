import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CURRENCY_BY_CODE, minorToDecimalString, minorToNumber } from '@tezaccount/shared';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InlineReceiptPanel } from '../sales/inline-receipt-panel';
import { CASH_ACCOUNT_CODE } from '../sales/payment-method-account';
import { useBillEntry } from './use-bill-entry';
import { SettlementToggle } from '../sales/settlement-toggle';
import { BillPostSave, type PostedBill } from './bill-post-save';
import { BillQuickCreate } from './bill-quick-create';
import { NewSupplierBillHeaderFields } from './new-supplier-bill-header-fields';
import { usePurchasesOverview } from './purchases.queries';
import type { PurchasesOverviewDto, PurchasesSupplierDto } from './purchases.types';
import { SupplierBillLinesSection } from './supplier-bill-lines-section';
import { hasPurchaseTaxId, canBillOrderDirectly, emptyBillProdRow, previewForeignBaseAmount } from './supplier-bill-rows';
import { billExpensesTotalMinor, billProductsTotalMinor } from './supplier-bill-total';
import { useBillPost } from './use-bill-post';

export interface NewSupplierBillPageProps { onNavigate: NavigateFn; initialPoId?: string; }
type BillProduct = PurchasesOverviewDto['products'][number];

export function NewSupplierBillPage({ onNavigate, initialPoId }: NewSupplierBillPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const ovQuery = usePurchasesOverview();
  const sessionQuery = useSessionQuery();
  const modules = useSmartSettings().data?.modules;
  const fxEnabled = Boolean(modules?.fx);
  const allowLineRoles = fxEnabled || Boolean(modules?.fixedAssets);

  const {
    payload, draft, restore, openPos, idemKeyRef, handleCurrencyChange, handleSelectPo, reset,
    setSupplierId, setPay, setHdr, setFxFields, setProdRows, setExpRows, setSettlement,
    moreOpen, setMoreOpen, allowOverbilling, setAllowOverbilling,
  } = useBillEntry(ovQuery.data, initialPoId);
  const { supplierId, sourcePoId, hdr, fxFields, prodRows, expRows, settlement, pay } = payload;
  const [posted, setPosted] = useState<PostedBill | null>(null);
  const [extraSuppliers, setExtraSuppliers] = useState<PurchasesSupplierDto[]>([]);
  const [extraProducts, setExtraProducts] = useState<BillProduct[]>([]);
  const [newSupplierName, setNewSupplierName] = useState<string | null>(null);
  const [newProductTarget, setNewProductTarget] = useState<{ idx: number; name: string } | null>(null);

  const digits = CURRENCY_BY_CODE.get(fxFields.currencyCode)?.minorDigits ?? 2;
  const prodMinor = billProductsTotalMinor(prodRows, digits);
  const expMinor = billExpensesTotalMinor(expRows, digits);
  const totalMinor = prodMinor + expMinor;
  const totalMajor = digits ? minorToDecimalString(totalMinor, digits) : totalMinor.toString();
  const total = minorToNumber(totalMinor, digits);
  const prodTotal = minorToNumber(prodMinor, digits);
  const expTotal = minorToNumber(expMinor, digits);
  const basePreviewTotal = previewForeignBaseAmount(totalMinor, fxFields.currencyCode, fxFields.exchangeRate);
  const suppliers = [...(ovQuery.data?.suppliers ?? []), ...extraSuppliers];
  const { post, isPending } = useBillPost(
    {
      supplierId, sourcePoId, allowOverbilling, draft: draft.source, ...hdr, ...fxFields,
      prodRows, expRows, settlement, payment: { ...pay, amount: pay.amount.trim() || totalMajor }, total, suppliers,
    },
    idemKeyRef,
    { onSaveAndNew: () => resetForm(true), onPosted: setPosted }
  );
  const { formProps, postButtonProps } = usePostingForm(() => post('sheet'));

  if (ovQuery.isPending || !ovQuery.data) {
    return <PageSkeleton variant="form" label={t('newBill.loading')} />;
  }

  const data = ovQuery.data;
  const products = [...data.products, ...extraProducts];
  const hasTaxId = hasPurchaseTaxId(sessionQuery.data?.organization);
  const docPrefix = fxFields.currencyCode !== 'PKR' ? fxFields.currencyCode : currencyPrefix;

  if (!posted && sourcePoId && !data.purchaseOrders.some(po => po.id === sourcePoId && canBillOrderDirectly(po))) {
    return <div role="alert">{t('goods.stale')} <Button onClick={() => onNavigate('purchase-orders')}>{t('page.titles.orders')}</Button></div>;
  }

  function resetForm(keepSupplier: boolean) {
    setPosted(null);
    reset(keepSupplier);
  }

  function handleSupplierCreated(party: { id: string; accountNumber: string; businessName: string; phone: string | null; termDays: number; status: string }) {
    setExtraSuppliers((prev) => [...prev, { ...party, defaultSupplierWarrantyDays: null, balanceDueMinor: '0', balanceDue: 0 }]);
    handleSelectPo('');
    setSupplierId(party.id);
  }

  function handleProductCreated(idx: number, p: { id: string; code: string; name: string; defaultBusinessUnitId: string | null; purchaseCost: number; defaultShelfLifeDays?: number | null; defaultSupplierWarrantyDays?: number | null }) {
    setExtraProducts((prev) => [...prev, { ...p, defaultShelfLifeDays: p.defaultShelfLifeDays ?? null, defaultSupplierWarrantyDays: p.defaultSupplierWarrantyDays ?? null }]);
    setProdRows((rows) => rows.map((r, i) => (i === idx ? { ...r, productId: p.id } : r)));
  }

  return (
    <>
      <form {...formProps} className="space-y-5">
        <SectionHeader
          title={t('newBill.title')} subtitle={t('newBill.subtitle')}
          actions={
            <div className="flex items-center gap-2">
              <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('purchases')}><ArrowLeft className="size-3.5 rtl:rotate-180" /> {t('newBill.back')}</Button>
              <Button type="button" size="xs" variant="outline" disabled={isPending} onClick={() => void post('new')}>{t('newBill.saveAndNew')}</Button>
              <Button {...postButtonProps} size="xs" variant="primary" disabled={isPending}>{isPending ? t('common:states.posting') : t('actions.postBill')}</Button>
            </div>
          }
        />
        <DocumentDraftPanel state={draft} payload={payload} onRestore={restore} disabled={isPending} />
        <SettlementToggle value={settlement} nowLabel={t('settlement.cash')} laterLabel={t('settlement.credit')} ariaLabel={t('settlement.label')} onChange={setSettlement} />

        <NewSupplierBillHeaderFields
          suppliers={suppliers} openPos={openPos} currencyPrefix={currencyPrefix} fxEnabled={fxEnabled}
          currencyCode={fxFields.currencyCode} exchangeRate={fxFields.exchangeRate} shipmentRef={fxFields.shipmentRef}
          supplierId={supplierId} sourcePoId={sourcePoId} billDate={hdr.billDate} dueDate={hdr.dueDate}
          reference={hdr.reference} notes={hdr.notes} allowOverbilling={allowOverbilling} moreOpen={moreOpen}
          onToggleMore={() => setMoreOpen((v) => !v)} onCreateSupplier={setNewSupplierName} onSupplierChange={id => {
            handleSelectPo('');
            setSupplierId(id);
          }}
          onSelectPo={handleSelectPo} onBillDateChange={(v) => setHdr((h) => ({ ...h, billDate: v }))} onDueDateChange={(v) => setHdr((h) => ({ ...h, dueDate: v }))}
          onReferenceChange={(v) => setHdr((h) => ({ ...h, reference: v }))} onNotesChange={(v) => setHdr((h) => ({ ...h, notes: v }))}
          onOverbillingChange={setAllowOverbilling} onCurrencyChange={handleCurrencyChange}
          onExchangeRateChange={(v) => setFxFields((f) => ({ ...f, exchangeRate: v }))} onShipmentRefChange={(v) => setFxFields((f) => ({ ...f, shipmentRef: v }))}
        />

        <SupplierBillLinesSection
          products={products} expAccounts={data.expenseAccounts ?? []} fixedAssetAccounts={data.fixedAssetAccounts}
          clearingAccountCode={data.clearingAccountCode} allowLineRoles={allowLineRoles}
          billCurrency={fxFields.currencyCode} basePreviewTotal={basePreviewTotal}
          prodRows={prodRows} expRows={expRows} prodTotal={prodTotal} expTotal={expTotal} total={total}
          currencyPrefix={currencyPrefix} showTax={hasTaxId} showExpenses={moreOpen || expRows.length > 0 || allowLineRoles}
          onCreateProduct={(idx, name) => setNewProductTarget({ idx, name })}
          onAddProd={() => setProdRows((p) => [...p, emptyBillProdRow(`p-${Date.now()}`)])}
          onUpdateProd={(idx, patch) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
          onRemoveProd={(idx) => setProdRows((p) => p.filter((_, i) => i !== idx))}
          onAddExp={() => setExpRows((p) => [...p, { key: `e-${Date.now()}`, lineRole: 'expense', accountCode: '', description: '', amount: '', taxRatePct: '0' }])}
          onUpdateExp={(idx, patch) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
          onRemoveExp={(idx) => setExpRows((p) => p.filter((_, i) => i !== idx))}
        />

        {settlement === 'now' && (
          <InlineReceiptPanel
            alwaysOpen isOpen onToggle={() => undefined} bankAccounts={data.bankAccounts}
            activeBank={pay.bank} cashAccountCode={CASH_ACCOUNT_CODE} mode={pay.mode} amount={pay.amount}
            estimatedTotal={totalMajor} currencyPrefix={docPrefix}
            title={t('settlement.paidFrom')} direction="pay"
            onChangeBank={(bank) => setPay((p) => ({ ...p, bank }))} onChangeMode={(mode) => setPay((p) => ({ ...p, mode }))}
            onChangeAmount={(amount) => setPay((p) => ({ ...p, amount }))}
          />
        )}
      </form>
      <BillQuickCreate supplierName={newSupplierName} productTarget={newProductTarget} businessUnits={data.businessUnits} onCloseSupplier={() => setNewSupplierName(null)} onCloseProduct={() => setNewProductTarget(null)} onSupplierCreated={handleSupplierCreated} onProductCreated={handleProductCreated} />
      <BillPostSave key={posted?.id ?? 'none'} posted={posted} currencyPrefix={docPrefix} onNew={() => resetForm(false)} onClose={() => onNavigate('purchases')} />
    </>
  );
}
