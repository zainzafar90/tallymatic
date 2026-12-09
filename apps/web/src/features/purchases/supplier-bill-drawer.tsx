import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useCreateSupplierBillMutation } from './purchases.queries';
import type { PurchasesOverviewDto } from './purchases.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface SupplierBillDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  onClose: () => void;
}

export function SupplierBillDrawer({ isOpen, data, onClose }: SupplierBillDrawerProps) {
  const { t } = useTranslation(['purchases', 'common']);
  const firstProduct = data.products[0];
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [productId, setProductId] = useState(firstProduct?.id ?? '');
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState(String(firstProduct?.purchaseCost ?? 0));
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [lotCode, setLotCode] = useState('');
  const [supplierWarrantyDays, setSupplierWarrantyDays] = useState(
    String(firstProduct?.defaultSupplierWarrantyDays ?? 90)
  );
  const [shelfExpiryDate, setShelfExpiryDate] = useState('');

  const createBill = useCreateSupplierBillMutation();

  const supplierOptions = data.suppliers.map((s) => ({
    value: s.id,
    label: s.businessName,
    description: s.accountNumber,
  }));
  const productOptions = data.products.map((p) => ({
    value: p.id,
    label: p.name,
    description: p.code,
  }));

  function handleSelectProduct(nextId: string) {
    setProductId(nextId);
    const chosen = data.products.find((p) => p.id === nextId);

    if (chosen) {
      setUnitCost(String(chosen.purchaseCost));
      setSupplierWarrantyDays(String(chosen.defaultSupplierWarrantyDays ?? 90));
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      const res = await createBill.mutateAsync({
        supplierId,
        billDate: data.today,
        allowOverbilling: false,
        expenseLines: [],
        lines: [
          {
            productId,
            qty: Number(qty),
            unitCostMajor: unitCost,
            taxRatePct: Number(taxRatePct) || 0,
            lotCode: lotCode.trim() || undefined,
            supplierWarrantyDays: Number(supplierWarrantyDays) || undefined,
            shelfExpiryDate: shelfExpiryDate || undefined,
          },
        ],
      });

      toast.success(t('billDrawer.posted', { number: res.bill.billNumber }));
      setLotCode('');
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title={t('billDrawer.title')}
      subtitle={t('billDrawer.subtitle')}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Select searchable clearable label={t('common:fields.supplier')} placeholder={t('billDrawer.searchSupplier')} value={supplierId} options={supplierOptions} onChange={setSupplierId} />
        <Select searchable clearable label={t('common:fields.product')} placeholder={t('billDrawer.searchProduct')} value={productId} options={productOptions} onChange={handleSelectProduct} />

        <div className="grid grid-cols-3 gap-3">
          <Input id="vi-qty" type="number" min={1} step="1" inputMode="numeric" label={t('billDrawer.qty')} value={qty} onChange={(e) => setQty(e.target.value)} isMono required />
          <Input id="vi-cost" label={t('billDrawer.unitCost')} value={unitCost} onChange={(e) => setUnitCost(e.target.value)} isMono required />
          <Input id="vi-tax" type="number" min={0} max={100} label={t('billDrawer.taxPct')} value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} isMono />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Input id="vi-lot" label={t('billDrawer.lotCode')} placeholder={t('billDrawer.auto')} value={lotCode} onChange={(e) => setLotCode(e.target.value)} isMono />
          <Input id="vi-warr" type="number" min={0} label={t('billDrawer.warranty')} value={supplierWarrantyDays} onChange={(e) => setSupplierWarrantyDays(e.target.value)} isMono />
          <Input id="vi-exp" type="date" label={t('billDrawer.shelfExpiry')} value={shelfExpiryDate} onChange={(e) => setShelfExpiryDate(e.target.value)} />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={createBill.isPending || !supplierId || !productId}>
            {createBill.isPending ? t('common:states.posting') : t('actions.postBillStockLot')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
