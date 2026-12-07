import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { ManufacturingOverviewDto } from './manufacturing.api';
import { useManufacturingMutations } from './manufacturing.queries';

export type BomDrawerKind = 'bom' | 'assembly';

export function BomAssemblyDrawer({
  kind,
  data,
  onClose,
}: {
  kind: BomDrawerKind | null;
  data: ManufacturingOverviewDto;
  onClose: () => void;
}) {
  const [code, setCode] = useState('BOM-KIT-1');
  const [name, setName] = useState('Starter Repair Kit');
  const [finishedProductId, setFinishedProductId] = useState(data.products[0]?.id ?? '');
  const [componentProductId, setComponentProductId] = useState(data.products[1]?.id ?? data.products[0]?.id ?? '');
  const [qtyPerBatch, setQtyPerBatch] = useState('2');
  const [laborMajor, setLaborMajor] = useState('500');
  const [overheadMajor, setOverheadMajor] = useState('250');
  const [bomId, setBomId] = useState(data.boms[0]?.id ?? '');
  const [qtyProduced, setQtyProduced] = useState('1');
  const [warehouseId, setWarehouseId] = useState(data.warehouses[0]?.id ?? '');
  const { createBom, runAssembly } = useManufacturingMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'bom') {
        await createBom.mutateAsync({
          code,
          name,
          finishedProductId,
          yieldQtyBase: 1,
          laborCostMajor: laborMajor,
          overheadCostMajor: overheadMajor,
          expectedWastagePct: 0,
          components: [{ productId: componentProductId, qtyPerBatch: Number(qtyPerBatch), wastagePct: 0 }],
        });
        toast.success(`Created BOM ${code}`);
      } else if (kind === 'assembly') {
        const res = await runAssembly.mutateAsync({
          bomId: bomId || data.boms[0]?.id,
          jobDate: data.today,
          qtyProduced: Number(qtyProduced),
          warehouseId: warehouseId || undefined,
        });

        toast.success(`Posted Assembly Job ${res.assemblyJob.jobNumber}`);
      }

      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  const productOptions = data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }));

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'bom' ? 'Create Bill of Materials (BOM)' : 'Run Assembly Production (ASM)'}
      subtitle="Multi-level FIFO component consumption + applied labor & overhead"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'bom' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="BOM Code" value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label="Recipe Name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <Select searchable label="Finished Good" placeholder="Search finished good..." value={finishedProductId} onChange={setFinishedProductId} options={productOptions} />
            <Select searchable label="Component SKU" placeholder="Search component SKU..." value={componentProductId} onChange={setComponentProductId} options={productOptions} />
            <div className="grid grid-cols-3 gap-3">
              <Input label="Qty / Batch" type="number" step="0.01" value={qtyPerBatch} onChange={(e) => setQtyPerBatch(e.target.value)} required />
              <Input label="Labor (PKR)" isMono value={laborMajor} onChange={(e) => setLaborMajor(e.target.value)} required />
              <Input label="Overhead (PKR)" isMono value={overheadMajor} onChange={(e) => setOverheadMajor(e.target.value)} required />
            </div>
          </>
        ) : (
          <>
            <Select
              searchable
              label="BOM Recipe"
              placeholder="Search recipe..."
              value={bomId || data.boms[0]?.id || ''}
              onChange={setBomId}
              options={data.boms.map((b) => ({ value: b.id, label: `${b.code} — ${b.finishedProductName}` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Qty to Produce" type="number" step="0.01" value={qtyProduced} onChange={(e) => setQtyProduced(e.target.value)} required />
              <Select
                label="Warehouse"
                value={warehouseId || data.warehouses[0]?.id || ''}
                onChange={setWarehouseId}
                options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` }))}
              />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={createBom.isPending || runAssembly.isPending}>
            {kind === 'bom' ? 'Save BOM' : 'Post ASM Job'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
