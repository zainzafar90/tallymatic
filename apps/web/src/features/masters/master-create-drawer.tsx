import { useState, type FormEvent } from 'react';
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

export type MasterEntityTab = 'customers' | 'suppliers' | 'products' | 'units';

export interface MasterCreateDrawerProps {
  isOpen: boolean;
  entity: MasterEntityTab;
  data: MastersOverviewDto;
  editRecord?: EditableMasterRecord;
  onClose: () => void;
}

const CREATE_TITLES: Record<MasterEntityTab, string> = {
  customers: 'Add Customer',
  suppliers: 'Add Supplier',
  products: 'Add Product',
  units: 'Add Business Unit',
};

const EDIT_TITLES: Record<MasterEntityTab, string> = {
  customers: 'Edit Customer',
  suppliers: 'Edit Supplier',
  products: 'Edit Product',
  units: 'Edit Business Unit',
};

export function MasterCreateDrawer({ isOpen, entity, data, editRecord, onClose }: MasterCreateDrawerProps) {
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

  const title = editRecord ? EDIT_TITLES[entity] : CREATE_TITLES[entity];

  function updateField<K extends keyof MasterFormState>(key: K, value: MasterFormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      if (entity === 'customers') {
        const common = {
          businessName: form.name,
          phone: form.phone || undefined,
          termDays: Number(form.termDays) || 0,
          creditLimitMajor: form.creditOrSale || '0',
        };

        if (editRecord) {
          await updateCustomer.mutateAsync({ id: editRecord.id, payload: common });
        } else {
          await createCustomer.mutateAsync({ ...common, defaultDiscountPct: 0, isTaxFiler: true });
        }
      } else if (entity === 'suppliers') {
        const common = {
          businessName: form.name,
          phone: form.phone || undefined,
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
          name: form.name,
          code: form.code || undefined,
          categoryId: form.categoryId || null,
          defaultBusinessUnitId: form.unitId || undefined,
          salePriceMajor: form.creditOrSale || '0',
          purchaseCostMajor: form.purchaseCost || '0',
          lowStockThreshold: Number(form.lowStockThreshold) || 0,
          defaultSupplierWarrantyDays: Number(form.supplierWarrantyDays) || null,
          defaultCustomerWarrantyDays: Number(form.customerWarrantyDays) || null,
          warrantyCapPolicy: form.capPolicy,
        };

        if (editRecord) {
          await updateProduct.mutateAsync({ id: editRecord.id, payload: common });
        } else {
          await createProduct.mutateAsync({
            ...common,
            productType: 'stock',
            trackLots: true,
            trackSerials: false,
            trackShelfExpiry: false,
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

      toast.success(`${title} saved`);
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog isOpen={isOpen} title={title} size="md" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <MasterFormFields entity={entity} data={data} form={form} onChange={updateField} />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={isPending}>
            {isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
