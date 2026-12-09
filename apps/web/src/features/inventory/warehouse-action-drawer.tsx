import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ParseKeys } from 'i18next';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useWarehouseMutations } from './warehouses.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type WarehouseDrawerKind = 'warehouse' | 'uom';

export interface WarehouseActionDrawerProps {
  kind: WarehouseDrawerKind | null;
  onClose: () => void;
}

const DRAWER_TITLES: Record<WarehouseDrawerKind, ParseKeys<'inventory'>> = {
  warehouse: 'drawers.warehouse.title',
  uom: 'drawers.uom.title',
};

export function WarehouseActionDrawer({ kind, onClose }: WarehouseActionDrawerProps) {
  const { t } = useTranslation(['inventory', 'common']);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [whType, setWhType] = useState('standard');
  const { createWarehouse, createUom } = useWarehouseMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'warehouse') {
        await createWarehouse.mutateAsync({ code, name, warehouseType: whType });
        toast.success(t('drawers.warehouse.toast.added', { name }));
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
          <Button type="submit" disabled={createWarehouse.isPending || createUom.isPending}>
            {t('common:actions.save')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
