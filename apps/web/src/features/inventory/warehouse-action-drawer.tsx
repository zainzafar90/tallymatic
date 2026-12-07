import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { WarehousesOverviewDto } from './warehouses.api';
import { useWarehouseMutations } from './warehouses.queries';

export type WarehouseDrawerKind = 'warehouse' | 'transfer' | 'uom';

export interface WarehouseActionDrawerProps {
  kind: WarehouseDrawerKind | null;
  data: WarehousesOverviewDto;
  onClose: () => void;
}

const DRAWER_TITLES: Record<WarehouseDrawerKind, string> = {
  warehouse: 'New Warehouse Location',
  transfer: 'Transfer Stock Between Warehouses',
  uom: 'Add Unit of Measure',
};

export function WarehouseActionDrawer({ kind, data, onClose }: WarehouseActionDrawerProps) {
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'warehouse') {
        await createWarehouse.mutateAsync({ code, name, warehouseType: whType });
        toast.success(`Added warehouse ${name}`);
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

        toast.success(`Transferred ${res.transfer.qtyBase} units (${res.transfer.transferNumber})`);
      } else if (kind === 'uom') {
        await createUom.mutateAsync({ code, name });
        toast.success(`Added UOM ${code.toUpperCase()}`);
      }

      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind ? DRAWER_TITLES[kind] : ''}
      subtitle="Preserves Dual-Clock lot expiry & FIFO cost layers"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'warehouse' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="POS-1" required />
              <Select
                label="Type"
                value={whType}
                onChange={setWhType}
                options={[
                  { value: 'standard', label: 'Standard Godown' },
                  { value: 'pos_counter', label: 'POS Counter' },
                  { value: 'in_transit', label: 'In-Transit' },
                  { value: 'quarantine_claim', label: 'Warranty Quarantine' },
                ]}
              />
            </div>
            <Input label="Warehouse Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Hall Road Counter" required />
          </>
        )}

        {kind === 'transfer' && (
          <>
            <Select
              label="From Warehouse"
              value={fromWhId}
              onChange={setFromWhId}
              options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name} (${w.totalUnitsOnHand})` }))}
            />
            <Select
              label="To Warehouse"
              value={toWhId}
              onChange={setToWhId}
              options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` }))}
            />
            <Select
              searchable
              label="Product"
              placeholder="Search SKU or product..."
              value={productId}
              onChange={setProductId}
              options={data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Quantity" isMono type="number" step="0.01" value={qty} onChange={(e) => setQty(e.target.value)} required />
              <Select
                label="UOM"
                value={uomId}
                onChange={setUomId}
                options={[
                  { value: '', label: 'Base Unit (PCS)' },
                  ...data.uoms.map((u) => ({ value: u.id, label: `${u.code} (${u.name})` })),
                ]}
              />
            </div>
            <Input label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Restock counter shelf" />
          </>
        )}

        {kind === 'uom' && (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="BOX" required />
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Box of 12" required />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={createWarehouse.isPending || transferStock.isPending || createUom.isPending}>
            Save
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
