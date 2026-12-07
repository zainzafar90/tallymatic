import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { WarehousesOverviewDto } from './warehouses.api';
import { useWarehouseMutations } from './warehouses.queries';

export type InventoryExtraDrawerKind = 'adjustment' | 'product_uom';

export interface StockAdjustmentDrawerProps {
  kind: InventoryExtraDrawerKind | null;
  data: WarehousesOverviewDto;
  onClose: () => void;
}

const OFFSET_ACCOUNTS = [
  { value: '', label: 'Default Stock Adjustment Account' },
  { value: '310201', label: 'Opening Equity / Reserves (310201)' },
  { value: '710101', label: 'Shop Expense / Shrinkage (710101)' },
];

export function StockAdjustmentDrawer({ kind, data, onClose }: StockAdjustmentDrawerProps) {
  const defaultWh = data.warehouses.find((w) => w.isDefault) ?? data.warehouses[0];
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [date, setDate] = useState(data.today);
  const [productId, setProductId] = useState(data.products[0]?.id ?? '');
  const [warehouseId, setWarehouseId] = useState(defaultWh?.id ?? '');
  const [offsetAccountCode, setOffsetAccountCode] = useState('');
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [lotCode, setLotCode] = useState('');
  const [warrantyDays, setWarrantyDays] = useState('90');
  const [reference, setReference] = useState('');
  const [uomId, setUomId] = useState(data.uoms[0]?.id ?? '');
  const [factor, setFactor] = useState('12');
  const [packPrice, setPackPrice] = useState('');

  const { adjustStock, upsertProductUom } = useWarehouseMutations();
  const productOptions = useMemo(
    () => data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` })),
    [data.products]
  );
  const warehouseOptions = data.warehouses
    .filter((w) => w.status === 'active')
    .map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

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
          lotCode: lotCode.trim() || undefined,
          supplierWarrantyDays: direction === 'in' && warrantyDays ? Number(warrantyDays) : undefined,
          reference: reference.trim() || undefined,
        });

        toast.success(`Posted stock adjustment ${res.voucherNo}`);
      } else if (kind === 'product_uom') {
        await upsertProductUom.mutateAsync({
          productId,
          payload: { uomId, conversionFactor: Number(factor), salePriceMajor: packPrice.trim() || undefined },
        });
        toast.success('Saved product pack size');
      }

      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'adjustment' ? 'Stock Adjustment (In / Out)' : 'Configure Product Pack Size'}
      subtitle={kind === 'adjustment' ? 'Add opening stock or write off damaged items with automatic ledger balancing.' : 'Set box or carton pack conversion factor for a product.'}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        <Combobox label="Product" value={productId} onChange={setProductId} options={productOptions} placeholder="Search product code or name..." />

        {kind === 'adjustment' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Adjustment Type"
                value={direction}
                onChange={(v) => setDirection(v as 'in' | 'out')}
                options={[
                  { value: 'in', label: 'Stock In (Opening / Found)' },
                  { value: 'out', label: 'Stock Out (Damaged / Shrinkage)' },
                ]}
              />
              <Input label="Date" type="date" isMono value={date} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select label="Warehouse" value={warehouseId} onChange={setWarehouseId} options={warehouseOptions} />
              <Select label="Offset Account" value={offsetAccountCode} onChange={setOffsetAccountCode} options={OFFSET_ACCOUNTS} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Quantity" type="number" step="0.01" min="0.01" isMono value={qty} onChange={(e) => setQty(e.target.value)} required />
              {direction === 'in' && (
                <Input label="Unit Cost (PKR)" isMono value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required />
              )}
            </div>
            {direction === 'in' && (
              <div className="grid grid-cols-2 gap-3">
                <Input label="Batch / Lot Code (Optional)" value={lotCode} onChange={(e) => setLotCode(e.target.value)} placeholder="OS-LOT-01" />
                <Input label="Supplier Warranty (days)" type="number" min={0} isMono value={warrantyDays} onChange={(e) => setWarrantyDays(e.target.value)} />
              </div>
            )}
            <Input label="Reference / Reason" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Physical stock count adjustment" />
          </>
        )}

        {kind === 'product_uom' && (
          <>
            <Select label="Unit of Measure" value={uomId} onChange={setUomId} options={data.uoms.map((u) => ({ value: u.id, label: `${u.code} · ${u.name}` }))} />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Units per Pack" type="number" min="0.01" step="0.01" isMono value={factor} onChange={(e) => setFactor(e.target.value)} required />
              <Input label="Pack Sale Price (Optional)" isMono value={packPrice} onChange={(e) => setPackPrice(e.target.value)} placeholder="e.g. 12000" />
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={adjustStock.isPending || upsertProductUom.isPending}>Save</Button>
        </div>
      </form>
    </SheetDialog>
  );
}
