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
  const [allowance, setAllowance] = useState('0');
  const [yieldQty, setYieldQty] = useState('1');
  const [laborMajor, setLaborMajor] = useState('0');
  const [overheadMajor, setOverheadMajor] = useState('0');
  const [bomId, setBomId] = useState(data.boms[0]?.id ?? '');
  const [jobDate, setJobDate] = useState(data.today);
  const [wastage, setWastage] = useState('0');
  const [lotCode, setLotCode] = useState('');
  const [notes, setNotes] = useState('');
  const [assemblyKey, setAssemblyKey] = useState(() => crypto.randomUUID());
  const [qtyProduced, setQtyProduced] = useState('1');
  const [warehouseId, setWarehouseId] = useState(data.warehouses[0]?.id ?? '');
  const { createBom, runAssembly } = useManufacturingMutations();
  const pending = createBom.isPending || runAssembly.isPending;
  const recipe = bomId || data.boms[0]?.id || '';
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
          expectedWastagePct: Number(allowance),
          components: components.map(c => ({ productId: c.productId, qtyPerBatch: Number(c.qty), wastagePct: Number(c.wastage) })),
        });
        toast.success(t('bom.toast.created', { code }));
        setCode('');
        setName('');
        setFinishedProductId('');
        setComponents([newComponent()]);
        setYieldQty('1');
        setAllowance('0');
        setLaborMajor('0');
        setOverheadMajor('0');
      } else if (kind === 'assembly') {
        const res = await runAssembly.mutateAsync({
          key: assemblyKey,
          body: {
            bomId: recipe,
            jobDate,
            qtyProduced: Number(qtyProduced),
            actualWastageQty: Number(wastage),
            lotCode: lotCode.trim() || undefined,
            notes: notes.trim() || undefined,
            warehouseId: warehouseId || data.warehouses[0]?.id,
          },
        });

        setAssemblyKey(crypto.randomUUID());
        setQtyProduced('1');
        setJobDate(data.today);
        setWastage('0');
        setLotCode('');
        setNotes('');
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
      onClose={() => !pending && onClose()}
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
            <Input label={t('bom.allowance')} type="number" min="0" max="99" step="0.01" value={allowance} onChange={e => setAllowance(e.target.value)} required />
            <p className="text-sm text-zinc-600 dark:text-zinc-300">{t('bom.allowanceHelp')}</p>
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
              value={recipe}
              onChange={setBomId}
              options={data.boms.map((b) => ({ value: b.id, label: `${b.code} — ${b.finishedProductName}` }))}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label={t('bom.completedOn')} type="date" max={data.today} value={jobDate} onChange={e => setJobDate(e.target.value)} required />
              <Select
                label={t('common:fields.warehouse')}
                value={warehouseId || data.warehouses[0]?.id || ''}
                onChange={setWarehouseId}
                options={data.warehouses.map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` }))}
              />
              <Input label={t('bom.qtyToProduce')} type="number" min="0.0001" step="0.0001" value={qtyProduced} onChange={e => setQtyProduced(e.target.value)} required />
              <Input label={t('bom.actualWaste')} type="number" min="0" step="0.0001" value={wastage} onChange={e => setWastage(e.target.value)} required />
            </div>
            <p className="text-sm text-zinc-600 dark:text-zinc-300">{t('bom.wasteHint', { pct: data.boms.find(b => b.id === recipe)?.expectedWastagePct ?? 0 })}</p>
            <Input label={t('bom.lotCode')} maxLength={80} value={lotCode} onChange={e => setLotCode(e.target.value)} />
            <Input label={t('bom.notes')} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} />
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button {...postButtonProps} disabled={pending || (kind === 'bom' ? missingProduct || Boolean(selfUse) : !recipe || !jobDate)}>
            {kind === 'bom' ? t('bom.saveBom') : t('bom.postAsm')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
