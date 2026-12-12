import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { EditableLines } from '../../components/ui/editable-lines';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import type { ManufacturingOverviewDto } from './manufacturing.api';
import { useManufacturingMutations } from './manufacturing.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type BomDrawerKind = 'bom' | 'assembly';

function newComponent() {
  return { key: crypto.randomUUID(), productId: '', qty: '1', wastage: '0' };
}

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
  const currency = useSessionQuery().data?.organization?.baseCurrency;
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [finishedProductId, setFinishedProductId] = useState('');
  const [components, setComponents] = useState(() => [newComponent()]);
  const [yieldQty, setYieldQty] = useState('1');
  const [laborMajor, setLaborMajor] = useState('0');
  const [overheadMajor, setOverheadMajor] = useState('0');
  const [bomId, setBomId] = useState(data.boms[0]?.id ?? '');
  const [qtyProduced, setQtyProduced] = useState('1');
  const [warehouseId, setWarehouseId] = useState(data.warehouses[0]?.id ?? '');
  const { createBom, runAssembly } = useManufacturingMutations();
  const { formProps, postButtonProps } = usePostingForm(handleSubmit);
  const productOptions = data.products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }));
  const selfUse = finishedProductId && components.some(c => c.productId === finishedProductId);
  const missingProduct = !finishedProductId || components.some(c => !c.productId);

  async function handleSubmit() {
    try {
      if (kind === 'bom') {
        await createBom.mutateAsync({
          code,
          name,
          finishedProductId,
          yieldQtyBase: Number(yieldQty),
          laborCostMajor: laborMajor,
          overheadCostMajor: overheadMajor,
          expectedWastagePct: 0,
          components: components.map(c => ({ productId: c.productId, qtyPerBatch: Number(c.qty), wastagePct: Number(c.wastage) })),
        });
        toast.success(t('bom.toast.created', { code }));
        setCode('');
        setName('');
        setFinishedProductId('');
        setComponents([newComponent()]);
        setYieldQty('1');
        setLaborMajor('0');
        setOverheadMajor('0');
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

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'bom' ? t('bom.titleBom') : t('bom.titleAssembly')}
      subtitle={t('bom.subtitle')}
    >
      <form className="space-y-4" {...formProps}>
        {kind === 'bom' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('bom.code')} value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label={t('bom.recipeName')} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <Select searchable clearable label={t('bom.finishedGood')} placeholder={t('bom.finishedGoodPlaceholder')} value={finishedProductId} onChange={setFinishedProductId} options={productOptions} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Input label={t('bom.yield')} type="number" min="0.0001" step="0.0001" value={yieldQty} onChange={e => setYieldQty(e.target.value)} required />
              <Input label={t('bom.labor', { currency })} inputMode="decimal" isMono value={laborMajor} onChange={e => setLaborMajor(e.target.value)} required />
              <Input label={t('bom.overhead', { currency })} inputMode="decimal" isMono value={overheadMajor} onChange={e => setOverheadMajor(e.target.value)} required />
            </div>
            <EditableLines
              lines={components} onChange={setComponents} newLine={newComponent}
              addLabel={t('bom.addComponent')} removeLabel={number => t('bom.removeComponent', { number })}
            >
              {(component, number, change) => (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]">
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <Select
                      searchable clearable label={t('bom.component', { number })} placeholder={t('bom.componentPlaceholder')}
                      value={component.productId} onChange={productId => change({ productId })} options={productOptions}
                    />
                  </div>
                  <Input
                    label={t('bom.qtyPerBatch', { number })} type="number" min="0.0001" step="0.0001"
                    value={component.qty} onChange={e => change({ qty: e.target.value })} required
                  />
                  <Input
                    label={t('bom.wastage', { number })} type="number" min="0" max="99" step="0.01"
                    value={component.wastage} onChange={e => change({ wastage: e.target.value })} required
                  />
                </div>
              )}
            </EditableLines>
            {selfUse && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('bom.selfUse')}</p>}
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
          <Button {...postButtonProps} disabled={createBom.isPending || runAssembly.isPending || (kind === 'bom' && (missingProduct || Boolean(selfUse)))}>
            {kind === 'bom' ? t('bom.saveBom') : t('bom.postAsm')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
