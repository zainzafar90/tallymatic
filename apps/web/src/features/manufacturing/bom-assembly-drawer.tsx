import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { ManufacturingOverviewDto } from './manufacturing.api';
import { useManufacturingMutations } from './manufacturing.queries';
import { apiErrorMessage } from '../../app/api-error-message';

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
  const { t } = useTranslation(['manufacturing', 'common']);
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
        toast.success(t('bom.toast.created', { code }));
      } else if (kind === 'assembly') {
        const res = await runAssembly.mutateAsync({
          bomId: bomId || data.boms[0]?.id,
          jobDate: data.today,
          qtyProduced: Number(qtyProduced),
          warehouseId: warehouseId || undefined,
        });

        toast.success(t('bom.toast.posted', { jobNumber: res.assemblyJob.jobNumber }));
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  const productOptions = data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }));

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'bom' ? t('bom.titleBom') : t('bom.titleAssembly')}
      subtitle={t('bom.subtitle')}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'bom' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('bom.code')} value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label={t('bom.recipeName')} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <Select searchable clearable label={t('bom.finishedGood')} placeholder={t('bom.finishedGoodPlaceholder')} value={finishedProductId} onChange={setFinishedProductId} options={productOptions} />
            <Select searchable clearable label={t('bom.component')} placeholder={t('bom.componentPlaceholder')} value={componentProductId} onChange={setComponentProductId} options={productOptions} />
            <div className="grid grid-cols-3 gap-3">
              <Input label={t('bom.qtyPerBatch')} type="number" step="0.01" value={qtyPerBatch} onChange={(e) => setQtyPerBatch(e.target.value)} required />
              <Input label={t('bom.labor')} isMono value={laborMajor} onChange={(e) => setLaborMajor(e.target.value)} required />
              <Input label={t('bom.overhead')} isMono value={overheadMajor} onChange={(e) => setOverheadMajor(e.target.value)} required />
            </div>
          </>
        ) : (
          <>
            <Select
              searchable
              label={t('bom.recipe')}
              placeholder={t('bom.recipePlaceholder')}
              value={bomId || data.boms[0]?.id || ''}
              onChange={setBomId}
              options={data.boms.map((b) => ({ value: b.id, label: `${b.code} — ${b.finishedProductName}` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('bom.qtyToProduce')} type="number" step="0.01" value={qtyProduced} onChange={(e) => setQtyProduced(e.target.value)} required />
              <Select
                label={t('common:fields.warehouse')}
                value={warehouseId || data.warehouses[0]?.id || ''}
                onChange={setWarehouseId}
                options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` }))}
              />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={createBom.isPending || runAssembly.isPending}>
            {kind === 'bom' ? t('bom.saveBom') : t('bom.postAsm')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
