import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import {
  buildInitialMasterState,
  MasterFormFields,
  type MasterFormState,
} from './master-form-fields';
import {
  useCreateBusinessUnitMutation,
  useCreateCustomerMutation,
  useCreateProductMutation,
  useCreateSupplierMutation,
  useUpdateBusinessUnitMutation,
  useUpdateCustomerMutation,
  useUpdateProductMutation,
  useUpdateSupplierMutation,
} from './masters.queries';
import type { EditableMasterRecord, MastersOverviewDto } from './masters.types';
import { apiErrorMessage } from '../../app/api-error-message';

export type MasterEntityTab = 'customers' | 'suppliers' | 'products' | 'units';

export interface MasterCreateDrawerProps {
  isOpen: boolean;
  entity: MasterEntityTab;
  data: MastersOverviewDto;
  editRecord?: EditableMasterRecord;
  onClose: () => void;
}

export function MasterCreateDrawer({ isOpen, entity, data, editRecord, onClose }: MasterCreateDrawerProps) {
  const { t } = useTranslation(['masters', 'common']);
  const [form, setForm] = useState<MasterFormState>(() => buildInitialMasterState(entity, data, editRecord));

  const createCustomer = useCreateCustomerMutation();
  const updateCustomer = useUpdateCustomerMutation();
  const createSupplier = useCreateSupplierMutation();
  const updateSupplier = useUpdateSupplierMutation();
  const createProduct = useCreateProductMutation();
  const updateProduct = useUpdateProductMutation();
  const createUnit = useCreateBusinessUnitMutation();
  const updateUnit = useUpdateBusinessUnitMutation();

  const isPending =
    createCustomer.isPending || updateCustomer.isPending ||
    createSupplier.isPending || updateSupplier.isPending ||
    createProduct.isPending || updateProduct.isPending ||
    createUnit.isPending || updateUnit.isPending;

  const title = editRecord ? t(`masters:titles.edit.${entity}`) : t(`masters:titles.create.${entity}`);

  function updateField<K extends keyof MasterFormState>(key: K, value: MasterFormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      if (entity === 'customers') {
        const common = {
          customFields: form.customFields,
          businessName: form.name,
          phone: form.phone || undefined,
          email: form.email.trim() || undefined,
          billingAddress: form.billingAddress.trim() || undefined,
          ntn: form.ntn.trim() || undefined,
          stn: form.stn.trim() || undefined,
          termDays: Number(form.termDays) || 0,
          creditLimitMajor: form.creditOrSale || '0',
          defaultDiscountPct: Number(form.defaultDiscountPct) || 0,
          ...((data.priceLists?.length ?? 0) > 0 ? { priceListId: form.priceListId || null } : {}),
        };

        if (editRecord) {
          await updateCustomer.mutateAsync({ id: editRecord.id, payload: common });
        } else {
          await createCustomer.mutateAsync({ ...common, isTaxFiler: true });
        }
      } else if (entity === 'suppliers') {
        const common = {
          customFields: form.customFields,
          businessName: form.name,
          phone: form.phone || undefined,
          email: form.email.trim() || undefined,
          billingAddress: form.billingAddress.trim() || undefined,
          ntn: form.ntn.trim() || undefined,
          stn: form.stn.trim() || undefined,
          termDays: Number(form.termDays) || 0,
          defaultSupplierWarrantyDays: Number(form.supplierWarrantyDays) || null,
        };

        if (editRecord) {
          await updateSupplier.mutateAsync({ id: editRecord.id, payload: common });
        } else {
          await createSupplier.mutateAsync({ ...common, isTaxFiler: true });
        }
      } else if (entity === 'products') {
        const common = {
          customFields: form.customFields,
          name: form.name,
          code: form.code || undefined,
          productType: form.productType,
          barcode: form.barcode.trim() || undefined,
          hsCode: form.hsCode.trim() || undefined,
          categoryId: form.categoryId || null,
          preferredSupplierId: form.preferredSupplierId || null,
          defaultBusinessUnitId: form.unitId || undefined,
          salePriceMajor: form.creditOrSale || '0',
          purchaseCostMajor: form.purchaseCost || '0',
          lowStockThreshold: Number(form.lowStockThreshold) || 0,
          trackShelfExpiry: form.trackShelfExpiry,
          trackSerials: form.productType === 'stock' && form.trackSerials,
          defaultSupplierWarrantyDays: Number(form.supplierWarrantyDays) || null,
          defaultCustomerWarrantyDays: Number(form.customerWarrantyDays) || null,
          warrantyCapPolicy: form.capPolicy,
        };

        if (editRecord) {
          await updateProduct.mutateAsync({ id: editRecord.id, payload: common });
        } else {
          await createProduct.mutateAsync({
            ...common,
            trackLots: form.productType !== 'service',
            supplierWarrantyBufferDays: 0,
          });
        }
      } else {
        const common = {
          code: form.code || form.name.slice(0, 4).toUpperCase(),
          name: form.name,
          colorHex: form.colorHex,
          priorityRank: Number(form.priorityRank) || 100,
          defaultCashAccountId: form.cashAccountId || null,
        };

        if (editRecord) {
          await updateUnit.mutateAsync({ id: editRecord.id, payload: common });
        } else {
          await createUnit.mutateAsync({ ...common, isDefault: false });
        }
      }

      toast.success(t('masters:page.saved', { title }));
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog isOpen={isOpen} title={title} size="xl" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <MasterFormFields entity={entity} data={data} form={form} onChange={updateField} />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={isPending}>
            {isPending ? t('common:states.saving') : t('common:actions.save')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
