import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useCreateProductMutation } from './masters.queries';
import type { ProductMasterDto } from './masters.types';

const PRICE_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

export interface QuickCreateProductDialogProps {
  open: boolean;
  initialName: string;
  businessUnits: Array<{ id: string; name: string }>;
  onClose: () => void;
  onCreated: (product: ProductMasterDto) => void;
}

function ProductForm({ initialName, businessUnits, onClose, onCreated }: Omit<QuickCreateProductDialogProps, 'open'>) {
  const { t } = useTranslation('masters');
  const createProduct = useCreateProductMutation();
  const [name, setName] = useState(initialName);
  const [salePrice, setSalePrice] = useState('');
  const [unitId, setUnitId] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (name.trim().length < 2 || !PRICE_PATTERN.test(salePrice.trim())) {
      toast.error(t('quickCreate.productInvalid'));

      return;
    }

    try {
      const res = await createProduct.mutateAsync({
        name: name.trim(),
        productType: 'stock',
        salePriceMajor: salePrice.trim(),
        defaultBusinessUnitId: unitId || undefined,
        lowStockThreshold: 0,
        trackLots: true,
        trackSerials: false,
        trackShelfExpiry: false,
        warrantyCapPolicy: 'capped_by_supplier',
        supplierWarrantyBufferDays: 0,
      });

      onCreated(res.product);
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 pt-4">
      <Input label={t('quickCreate.name')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      <Input label={t('quickCreate.salePrice')} inputMode="decimal" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} isMono required />
      {businessUnits.length > 0 && (
        <Select
          label={t('quickCreate.division')}
          value={unitId}
          options={[{ value: '', label: t('quickCreate.divisionDefault') }, ...businessUnits.map((u) => ({ value: u.id, label: u.name }))]}
          onChange={setUnitId}
        />
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>{t('quickCreate.cancel')}</Button>
        <Button type="submit" variant="primary" size="sm" disabled={createProduct.isPending}>
          {createProduct.isPending ? t('quickCreate.saving') : t('quickCreate.save')}
        </Button>
      </div>
    </form>
  );
}

export function QuickCreateProductDialog({ open, ...rest }: QuickCreateProductDialogProps) {
  const { t } = useTranslation('masters');

  return (
    <SheetDialog isOpen={open} size="md" title={t('quickCreate.addProduct')} onClose={rest.onClose}>
      {open && <ProductForm {...rest} />}
    </SheetDialog>
  );
}
