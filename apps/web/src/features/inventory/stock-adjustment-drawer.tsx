import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ParseKeys } from 'i18next';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import type { WarehousesOverviewDto } from './warehouses.api';
import { useWarehouseMutations } from './warehouses.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type InventoryExtraDrawerKind = 'adjustment' | 'product_uom';

export interface StockAdjustmentDrawerProps {
  kind: InventoryExtraDrawerKind | null;
  data: WarehousesOverviewDto;
  onClose: () => void;
}

const OFFSET_ACCOUNTS: Array<{ value: string; labelKey: ParseKeys<'inventory'> }> = [
  { value: '', labelKey: 'drawers.adjustment.offsetDefault' },
  { value: '310201', labelKey: 'drawers.adjustment.offsetEquity' },
  { value: '710101', labelKey: 'drawers.adjustment.offsetShrinkage' },
];

export function StockAdjustmentDrawer({ kind, data, onClose }: StockAdjustmentDrawerProps) {
  const { t } = useTranslation(['inventory', 'common']);
  const defaultWh = data.warehouses.find((w) => w.isDefault) ?? data.warehouses[0];
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [date, setDate] = useState(data.today);
  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState(defaultWh?.id ?? '');
  const [offsetAccountCode, setOffsetAccountCode] = useState('');
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [lotCode, setLotCode] = useState('');
  const [warrantyDays, setWarrantyDays] = useState('90');
  const [reference, setReference] = useState('');
  const [uomId, setUomId] = useState('');
  const [factor, setFactor] = useState('12');
  const [packPrice, setPackPrice] = useState('');

  const { adjustStock, upsertProductUom } = useWarehouseMutations();
  const productOptions = useMemo(
    () => data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` })),
    [data.products]
  );
  const warehouseOptions = data.warehouses
    .filter(w => w.status === 'active' && (direction === 'out' || w.warehouseType !== 'quarantine_claim'))
    .map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }));

  const needsPick = !productId || (kind === 'product_uom' && !uomId);
  const { formProps, postButtonProps } = usePostingForm(() => handlePost());

  async function handlePost() {
    if (needsPick) {
      return;
    }

    try {
      if (kind === 'adjustment') {
        const res = await adjustStock.mutateAsync({
          direction,
          date,
          productId,
          warehouseId: warehouseId || undefined,
          offsetAccountCode: offsetAccountCode || undefined,
          qty: Number(qty),
          unitCostMajor: direction === 'in' ? unitCost : undefined,
          serialNumber: serialNumber.trim() || undefined,
          lotCode: lotCode.trim() || undefined,
          supplierWarrantyDays: direction === 'in' && warrantyDays ? Number(warrantyDays) : undefined,
          reference: reference.trim() || undefined,
        });

        toast.success(t('drawers.adjustment.toast.posted', { voucherNo: res.voucherNo }));
      } else if (kind === 'product_uom') {
        await upsertProductUom.mutateAsync({
          productId,
          payload: { uomId, conversionFactor: Number(factor), salePriceMajor: packPrice.trim() || undefined },
        });
        toast.success(t('drawers.packSize.toast.saved'));
      }

      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'adjustment' ? t('drawers.adjustment.title') : t('drawers.packSize.title')}
      subtitle={kind === 'adjustment' ? t('drawers.adjustment.subtitle') : t('drawers.packSize.subtitle')}
    >
      <form className="space-y-4" {...formProps}>
        <Combobox label={t('common:fields.product')} value={productId} onChange={setProductId} options={productOptions} placeholder={t('drawers.adjustment.productPlaceholder')} />

        {kind === 'adjustment' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Select
                label={t('drawers.adjustment.type')}
                value={direction}
                onChange={value => {
                  if (value === 'in' && data.warehouses.some(w => w.id === warehouseId && w.warehouseType === 'quarantine_claim')) {
                    setWarehouseId(defaultWh?.id ?? '');
                  }

                  setDirection(value as 'in' | 'out');
                }}
                options={[
                  { value: 'in', label: t('drawers.adjustment.typeIn') },
                  { value: 'out', label: t('drawers.adjustment.typeOut') },
                ]}
              />
              <Input label={t('common:fields.date')} type="date" isMono value={date} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select label={t('common:fields.warehouse')} value={warehouseId} onChange={setWarehouseId} options={warehouseOptions} />
              <Select
                label={t('drawers.adjustment.offsetAccount')}
                value={offsetAccountCode}
                onChange={setOffsetAccountCode}
                options={OFFSET_ACCOUNTS.map((a) => ({ value: a.value, label: t(a.labelKey) }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('common:fields.quantity')} type="number" step="1" min="1" inputMode="numeric" isMono value={qty} onChange={(e) => setQty(e.target.value)} required />
              {direction === 'in' && (
                <Input label={t('drawers.adjustment.unitCost')} isMono value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required />
              )}
            </div>
            {direction === 'in' && (
              <div className="grid grid-cols-2 gap-3">
                <Input label={t('drawers.adjustment.lotCode')} value={lotCode} onChange={(e) => setLotCode(e.target.value)} placeholder="OS-LOT-01" />
                <Input label={t('drawers.adjustment.warrantyDays')} type="number" min={0} isMono value={warrantyDays} onChange={(e) => setWarrantyDays(e.target.value)} />
              </div>
            )}
            <Input label={t('history.serial')} maxLength={120} isMono value={serialNumber} onChange={e => setSerialNumber(e.target.value)} />
            <Input label={t('drawers.adjustment.reference')} value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t('drawers.adjustment.referencePlaceholder')} />
          </>
        )}

        {kind === 'product_uom' && (
          <>
            <Select label={t('drawers.packSize.uom')} value={uomId} onChange={setUomId} options={data.uoms.map((u) => ({ value: u.id, label: `${u.code} · ${u.name}` }))} />
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawers.packSize.unitsPerPack')} type="number" min="0.01" step="0.01" isMono value={factor} onChange={(e) => setFactor(e.target.value)} required />
              <Input label={t('drawers.packSize.packPrice')} isMono value={packPrice} onChange={(e) => setPackPrice(e.target.value)} placeholder={t('drawers.packSize.packPricePlaceholder')} />
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button {...postButtonProps} disabled={needsPick || adjustStock.isPending || upsertProductUom.isPending}>{t('common:actions.save')}</Button>
        </div>
      </form>
    </SheetDialog>
  );
}
