import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { minorToNumber } from '@tallymatic/shared';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import { InlineReceiptPanel } from '../sales/inline-receipt-panel';
import { CASH_ACCOUNT_CODE } from '../sales/payment-method-account';
import type { Settlement } from '../sales/settlement-plan';
import { SettlementToggle } from '../sales/settlement-toggle';
import { BillPostSave, type PostedBill } from './bill-post-save';
import { BillQuickCreate } from './bill-quick-create';
import { NewSupplierBillHeaderFields } from './new-supplier-bill-header-fields';
import { usePurchasesOverview } from './purchases.queries';
import type { PurchasesOverviewDto, PurchasesSupplierDto } from './purchases.types';
import { SupplierBillLinesSection, type BillExpRow, type BillProdRow } from './supplier-bill-lines-section';
import { buildRowsFromPo, emptyBillProdRow } from './supplier-bill-rows';
import { billExpensesTotalMinor, billProductsTotalMinor } from './supplier-bill-total';
import { useBillPost } from './use-bill-post';

export interface NewSupplierBillPageProps {
  onNavigate: NavigateFn;
  initialPoId?: string;
}

type BillProduct = PurchasesOverviewDto['products'][number];

export function NewSupplierBillPage({ onNavigate, initialPoId }: NewSupplierBillPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const ovQuery = usePurchasesOverview();
  const sessionQuery = useSessionQuery();

  const [supplierId, setSupplierId] = useState('');
  const [sourcePoId, setSourcePoId] = useState(initialPoId ?? '');
  const [allowOverbilling, setAllowOverbilling] = useState(false);
  const [billDate, setBillDate] = useState(() => todayPktIsoDate());
  const [dueDate, setDueDate] = useState('');
  const [reference, setReference] = useState('');
  const [prodRows, setProdRows] = useState<BillProdRow[]>([emptyBillProdRow('p-1')]);
  const [expRows, setExpRows] = useState<BillExpRow[]>([]);
  const [settlement, setSettlement] = useState<Settlement>('later');
  const [pay, setPay] = useState({ amount: '', bank: '', mode: 'cash' });
  const [moreOpen, setMoreOpen] = useState(Boolean(initialPoId));
  const [posted, setPosted] = useState<PostedBill | null>(null);
  const [extraSuppliers, setExtraSuppliers] = useState<PurchasesSupplierDto[]>([]);
  const [extraProducts, setExtraProducts] = useState<BillProduct[]>([]);
  const [newSupplierName, setNewSupplierName] = useState<string | null>(null);
  const [newProductTarget, setNewProductTarget] = useState<{ idx: number; name: string } | null>(null);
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

  const prodTotal = minorToNumber(billProductsTotalMinor(prodRows));
  const expTotal = minorToNumber(billExpensesTotalMinor(expRows));
  const suppliers = [...(ovQuery.data?.suppliers ?? []), ...extraSuppliers];
  const { post, isPending } = useBillPost(
    {
      supplierId, sourcePoId, allowOverbilling, billDate, dueDate, reference, prodRows, expRows, settlement, payment: pay,
      total: prodTotal + expTotal,
      supplierOf: (id) => {
        const found = suppliers.find((x) => x.id === id);

        return { name: found?.businessName ?? '', phone: found?.phone ?? '' };
      },
    },
    idemKeyRef,
    { onSaveAndNew: () => resetForm(true), onPosted: setPosted }
  );

  if (ovQuery.isPending || !ovQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('newBill.loading')}</div>;
  }

  const data = ovQuery.data;
  const products = [...data.products, ...extraProducts];
  const expAccounts = data.expenseAccounts ?? [{ id: 'default', code: '710101', name: 'Shop Rent & Utilities' }];
  const openPos = data.purchaseOrders.filter(
    (po) => po.supplierId === supplierId && (po.status === 'approved' || po.status === 'partially_fulfilled')
  );
  const org = sessionQuery.data?.organization;
  const hasTaxId = Boolean(org?.ntn?.trim() || org?.stn?.trim());
  const { formProps, postButtonProps } = usePostingForm(() => void post('sheet'));

  function handleSelectPo(nextPoId: string) {
    setSourcePoId(nextPoId);
    const po = openPos.find((o) => o.id === nextPoId);

    if (po) {
      setProdRows(buildRowsFromPo(po));
      setReference((prev) => prev || po.poNumber);
    }
  }

  function resetForm(keepSupplier: boolean) {
    idemKeyRef.current = crypto.randomUUID();
    setProdRows([emptyBillProdRow(`p-${Date.now()}`)]);
    setExpRows([]);
    setReference('');
    setDueDate('');
    setSourcePoId('');
    setAllowOverbilling(false);
    setPay({ amount: '', bank: '', mode: 'cash' });
    setPosted(null);

    if (!keepSupplier) {
      setSupplierId('');
      setSettlement('later');
    }
  }

  return (
    <>
      <form {...formProps} className="space-y-5">
        <SectionHeader
          title={t('newBill.title')}
          subtitle={t('newBill.subtitle')}
          actions={
            <div className="flex items-center gap-2">
              <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('purchases')}>
                <ArrowLeft className="size-3.5 rtl:rotate-180" /> {t('newBill.back')}
              </Button>
              <Button type="button" size="xs" variant="outline" disabled={isPending} onClick={() => void post('new')}>
                {t('newBill.saveAndNew')}
              </Button>
              <Button {...postButtonProps} size="xs" variant="primary" disabled={isPending}>
                {isPending ? t('common:states.posting') : t('actions.postBill')}
              </Button>
            </div>
          }
        />

        <SettlementToggle value={settlement} nowLabel={t('settlement.paid')} laterLabel={t('settlement.credit')} ariaLabel={t('settlement.label')} onChange={setSettlement} />

        <NewSupplierBillHeaderFields
          suppliers={suppliers} openPos={openPos} currencyPrefix={currencyPrefix}
          supplierId={supplierId} sourcePoId={sourcePoId} billDate={billDate} dueDate={dueDate}
          reference={reference} allowOverbilling={allowOverbilling}
          moreOpen={moreOpen} onToggleMore={() => setMoreOpen((v) => !v)} onCreateSupplier={setNewSupplierName}
          onSupplierChange={(id) => {
            setSupplierId(id);
            setSourcePoId('');
          }}
          onSelectPo={handleSelectPo} onBillDateChange={setBillDate} onDueDateChange={setDueDate}
          onReferenceChange={setReference} onOverbillingChange={setAllowOverbilling}
        />

        <SupplierBillLinesSection
          products={products} expAccounts={expAccounts} prodRows={prodRows} expRows={expRows}
          prodTotal={prodTotal} expTotal={expTotal} currencyPrefix={currencyPrefix}
          showTax={hasTaxId} showExpenses={moreOpen || expRows.length > 0}
          onCreateProduct={(idx, name) => setNewProductTarget({ idx, name })}
          onAddProd={() => setProdRows((p) => [...p, emptyBillProdRow(`p-${Date.now()}`)])}
          onUpdateProd={(idx, patch) => setProdRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
          onRemoveProd={(idx) => setProdRows((p) => p.filter((_, i) => i !== idx))}
          onAddExp={() => setExpRows((p) => [...p, { key: `e-${Date.now()}`, accountCode: '', description: '', amount: '', taxRatePct: '0' }])}
          onUpdateExp={(idx, patch) => setExpRows((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
          onRemoveExp={(idx) => setExpRows((p) => p.filter((_, i) => i !== idx))}
        />

        {settlement === 'now' && (
          <InlineReceiptPanel
            alwaysOpen isOpen onToggle={() => undefined} bankAccounts={data.bankAccounts}
            activeBank={pay.bank} cashAccountCode={CASH_ACCOUNT_CODE} mode={pay.mode} amount={pay.amount}
            estimatedTotal={prodTotal + expTotal} currencyPrefix={currencyPrefix}
            title={t('settlement.paidFrom')} direction="pay"
            onChangeBank={(bank) => setPay((p) => ({ ...p, bank }))} onChangeMode={(mode) => setPay((p) => ({ ...p, mode }))}
            onChangeAmount={(amount) => setPay((p) => ({ ...p, amount }))}
          />
        )}
      </form>
      <BillQuickCreate
        supplierName={newSupplierName} productTarget={newProductTarget} businessUnits={data.businessUnits}
        onCloseSupplier={() => setNewSupplierName(null)} onCloseProduct={() => setNewProductTarget(null)}
        onSupplierCreated={(party) => {
          setExtraSuppliers((prev) => [...prev, { ...party, defaultSupplierWarrantyDays: null, balanceDueMinor: '0', balanceDue: 0 }]);
          setSupplierId(party.id);
          setSourcePoId('');
        }}
        onProductCreated={(idx, p) => {
          setExtraProducts((prev) => [...prev, { id: p.id, code: p.code, name: p.name, defaultBusinessUnitId: p.defaultBusinessUnitId, purchaseCost: p.purchaseCost, defaultShelfLifeDays: p.defaultShelfLifeDays ?? null, defaultSupplierWarrantyDays: p.defaultSupplierWarrantyDays ?? null }]);
          setProdRows((rows) => rows.map((r, i) => (i === idx ? { ...r, productId: p.id } : r)));
        }}
      />
      <BillPostSave
        key={posted?.id ?? 'none'} posted={posted} currencyPrefix={currencyPrefix}
        onNew={() => resetForm(false)} onClose={() => onNavigate('purchases')}
      />
    </>
  );
}
