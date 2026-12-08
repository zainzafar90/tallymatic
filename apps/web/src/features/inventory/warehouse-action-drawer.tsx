import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ParseKeys } from 'i18next';
import { isFractionalUom, qtyInputAttrs } from '@tallymatic/shared';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { WarehousesOverviewDto } from './warehouses.api';
import { useWarehouseMutations } from './warehouses.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type WarehouseDrawerKind = 'warehouse' | 'transfer' | 'uom';

export interface WarehouseActionDrawerProps {
  kind: WarehouseDrawerKind | null;
  data: WarehousesOverviewDto;
  onClose: () => void;
}

const DRAWER_TITLES: Record<WarehouseDrawerKind, ParseKeys<'inventory'>> = {
  warehouse: 'drawers.warehouse.title',
  transfer: 'drawers.transfer.title',
  uom: 'drawers.uom.title',
};

export function WarehouseActionDrawer({ kind, data, onClose }: WarehouseActionDrawerProps) {
  const { t } = useTranslation(['inventory', 'common']);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [whType, setWhType] = useState('standard');
  const [fromWhId, setFromWhId] = useState(data.warehouses[0]?.id ?? '');
  const [toWhId, setToWhId] = useState(data.warehouses[1]?.id ?? data.warehouses[0]?.id ?? '');
  const [productId, setProductId] = useState(data.products[0]?.id ?? '');
  const [qty, setQty] = useState('1');
  const [uomId, setUomId] = useState('');
  const [notes, setNotes] = useState('');
  const { createWarehouse, transferStock, createUom } = useWarehouseMutations();
  const selectedUom = data.uoms.find((u) => u.id === uomId);
  const transferQtyProps = qtyInputAttrs(isFractionalUom(selectedUom?.code));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'warehouse') {
        await createWarehouse.mutateAsync({ code, name, warehouseType: whType });
        toast.success(t('drawers.warehouse.toast.added', { name }));
      } else if (kind === 'transfer') {
        const res = await transferStock.mutateAsync({
          transferDate: data.today,
          fromWarehouseId: fromWhId,
          toWarehouseId: toWhId,
          productId,
          qty: Number(qty),
          uomId: uomId || undefined,
          notes: notes || undefined,
        });

        toast.success(t('drawers.transfer.toast.transferred', { count: res.transfer.qtyBase, number: res.transfer.transferNumber }));
      } else if (kind === 'uom') {
        await createUom.mutateAsync({ code, name });
        toast.success(t('drawers.uom.toast.added', { code: code.toUpperCase() }));
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind ? t(DRAWER_TITLES[kind]) : ''}
      subtitle={t('drawers.subtitle')}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'warehouse' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('common:fields.code')} value={code} onChange={(e) => setCode(e.target.value)} placeholder="POS-1" required />
              <Select
                label={t('drawers.warehouse.type')}
                value={whType}
                onChange={setWhType}
                options={[
                  { value: 'standard', label: t('drawers.warehouse.types.standard') },
                  { value: 'pos_counter', label: t('drawers.warehouse.types.posCounter') },
                  { value: 'in_transit', label: t('drawers.warehouse.types.inTransit') },
                  { value: 'quarantine_claim', label: t('drawers.warehouse.types.quarantine') },
                ]}
              />
            </div>
            <Input label={t('drawers.warehouse.name')} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('drawers.warehouse.namePlaceholder')} required />
          </>
        )}

        {kind === 'transfer' && (
          <>
            <Select
              label={t('drawers.transfer.from')}
              value={fromWhId}
              onChange={setFromWhId}
              options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name} (${w.totalUnitsOnHand})` }))}
            />
            <Select
              label={t('drawers.transfer.to')}
              value={toWhId}
              onChange={setToWhId}
              options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` }))}
            />
            <Select
              searchable
              label={t('common:fields.product')}
              placeholder={t('drawers.transfer.productPlaceholder')}
              value={productId}
              onChange={setProductId}
              options={data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('common:fields.quantity')} isMono type="number" min={transferQtyProps.min} step={transferQtyProps.step} inputMode={transferQtyProps.inputMode} value={qty} onChange={(e) => setQty(e.target.value)} required />
              <Select
                label={t('drawers.transfer.uom')}
                value={uomId}
                onChange={setUomId}
                options={[
                  { value: '', label: t('drawers.transfer.baseUnit') },
                  ...data.uoms.map((u) => ({ value: u.id, label: `${u.code} (${u.name})` })),
                ]}
              />
            </div>
            <Input label={t('common:fields.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('drawers.transfer.notesPlaceholder')} />
          </>
        )}

        {kind === 'uom' && (
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('common:fields.code')} value={code} onChange={(e) => setCode(e.target.value)} placeholder="BOX" required />
            <Input label={t('common:fields.name')} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('drawers.uom.namePlaceholder')} required />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={createWarehouse.isPending || transferStock.isPending || createUom.isPending}>
            {t('common:actions.save')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
