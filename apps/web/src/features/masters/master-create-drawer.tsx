import { useState, type FormEvent } from 'react';
import type { WarrantyCapPolicy } from '@tallymatic/shared';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import {
  useCreateBusinessUnitMutation,
  useCreateCustomerMutation,
  useCreateProductMutation,
  useCreateSupplierMutation,
} from './masters.queries';
import type { MastersOverviewDto } from './masters.types';

export type MasterEntityTab = 'customers' | 'suppliers' | 'products' | 'units';

export interface MasterCreateDrawerProps {
  isOpen: boolean;
  entity: MasterEntityTab;
  data: MastersOverviewDto;
  onClose: () => void;
}

const TITLES: Record<MasterEntityTab, string> = {
  customers: 'Add Customer',
  suppliers: 'Add Supplier',
  products: 'Add Product',
  units: 'Add Business Unit',
};

const NAME_LABELS: Record<MasterEntityTab, string> = {
  customers: 'Business Name',
  suppliers: 'Business Name',
  products: 'Product Name',
  units: 'Division Name',
};

const CAP_POLICY_OPTIONS: Array<{ value: WarrantyCapPolicy; label: string }> = [
  { value: 'capped_by_supplier', label: 'Capped by Supplier Warranty' },
  { value: 'sale_relative', label: 'Fixed Days From Sale Date' },
  { value: 'lot_fixed', label: 'Lot Fixed Expiry' },
  { value: 'none', label: 'No Warranty Tracking' },
];

export function MasterCreateDrawer({ isOpen, entity, data, onClose }: MasterCreateDrawerProps) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [termDays, setTermDays] = useState('0');
  const [creditOrSale, setCreditOrSale] = useState('0');
  const [purchaseCost, setPurchaseCost] = useState('0');
  const [supplierWarrantyDays, setSupplierWarrantyDays] = useState('90');
  const [customerWarrantyDays, setCustomerWarrantyDays] = useState('30');
  const [unitId, setUnitId] = useState(data.businessUnits[0]?.id ?? '');
  const [cashAccountId, setCashAccountId] = useState('');
  const [priorityRank, setPriorityRank] = useState('100');
  const [colorHex, setColorHex] = useState('#0F766E');
  const [capPolicy, setCapPolicy] = useState<WarrantyCapPolicy>('capped_by_supplier');

  const createCustomer = useCreateCustomerMutation();
  const createSupplier = useCreateSupplierMutation();
  const createProduct = useCreateProductMutation();
  const createUnit = useCreateBusinessUnitMutation();

  const isPending =
    createCustomer.isPending ||
    createSupplier.isPending ||
    createProduct.isPending ||
    createUnit.isPending;

  const unitOptions = data.businessUnits.map((u) => ({ value: u.id, label: `${u.code} · ${u.name}` }));
  const cashOptions = [
    { value: '', label: 'Shared Shop Till (230990 Clearing)' },
    ...data.bankAccounts
      .filter((acct) => acct.allowPaymentReceipt)
      .map((acct) => ({ value: acct.id, label: `${acct.code} · ${acct.name}` })),
  ];

  function resetForm() {
    setName('');
    setCode('');
    setPhone('');
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      if (entity === 'customers') {
        await createCustomer.mutateAsync({
          businessName: name,
          phone: phone || undefined,
          termDays: Number(termDays) || 0,
          creditLimitMajor: creditOrSale || '0',
          defaultDiscountPct: 0,
          isTaxFiler: true,
        });
      } else if (entity === 'suppliers') {
        await createSupplier.mutateAsync({
          businessName: name,
          phone: phone || undefined,
          termDays: Number(termDays) || 0,
          defaultSupplierWarrantyDays: Number(supplierWarrantyDays) || null,
          isTaxFiler: true,
        });
      } else if (entity === 'products') {
        await createProduct.mutateAsync({
          name,
          code: code || undefined,
          productType: 'stock',
          defaultBusinessUnitId: unitId || undefined,
          salePriceMajor: creditOrSale || '0',
          purchaseCostMajor: purchaseCost || '0',
          lowStockThreshold: 0,
          trackLots: true,
          trackSerials: false,
          trackShelfExpiry: false,
          defaultSupplierWarrantyDays: Number(supplierWarrantyDays) || null,
          defaultCustomerWarrantyDays: Number(customerWarrantyDays) || null,
          warrantyCapPolicy: capPolicy,
          supplierWarrantyBufferDays: 0,
        });
      } else {
        await createUnit.mutateAsync({
          code: code || name.slice(0, 4).toUpperCase(),
          name,
          colorHex,
          priorityRank: Number(priorityRank) || 100,
          defaultCashAccountId: cashAccountId || null,
          isDefault: false,
        });
      }

      toast.success(`${TITLES[entity]} saved`);
      resetForm();
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog isOpen={isOpen} title={TITLES[entity]} size="md" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Input
          id="master-name"
          label={NAME_LABELS[entity]}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />

        {(entity === 'products' || entity === 'units') && (
          <Input
            id="master-code"
            label={entity === 'units' ? 'Short Code (e.g. SOL, BAT)' : 'SKU / Code (optional)'}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required={entity === 'units'}
          />
        )}

        {(entity === 'customers' || entity === 'suppliers') && (
          <div className="grid grid-cols-2 gap-3">
            <Input id="master-phone" label="Phone / WhatsApp" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input id="master-terms" type="number" min={0} label="Credit Terms (days)" value={termDays} onChange={(e) => setTermDays(e.target.value)} isMono />
          </div>
        )}

        {entity === 'customers' && (
          <Input id="master-credit" label="Credit Limit (PKR)" value={creditOrSale} onChange={(e) => setCreditOrSale(e.target.value)} isMono />
        )}

        {entity === 'suppliers' && (
          <Input id="master-sup-warr" type="number" min={0} label="Default Supplier Shelf-Warranty (days)" value={supplierWarrantyDays} onChange={(e) => setSupplierWarrantyDays(e.target.value)} isMono />
        )}

        {entity === 'products' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input id="prod-sale" label="Sale Price (PKR)" value={creditOrSale} onChange={(e) => setCreditOrSale(e.target.value)} isMono />
              <Input id="prod-cost" label="Purchase Cost (PKR)" value={purchaseCost} onChange={(e) => setPurchaseCost(e.target.value)} isMono />
            </div>
            <Select label="Business Unit" value={unitId} options={unitOptions} onChange={setUnitId} />
            <Select label="Warranty Cap Policy" value={capPolicy} options={CAP_POLICY_OPTIONS} onChange={(v) => setCapPolicy(v as WarrantyCapPolicy)} />
            <div className="grid grid-cols-2 gap-3">
              <Input id="prod-sup-w" type="number" min={0} label="Supplier Warranty (days)" value={supplierWarrantyDays} onChange={(e) => setSupplierWarrantyDays(e.target.value)} isMono />
              <Input id="prod-cus-w" type="number" min={0} label="Customer Warranty (days)" value={customerWarrantyDays} onChange={(e) => setCustomerWarrantyDays(e.target.value)} isMono />
            </div>
          </>
        )}

        {entity === 'units' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input id="unit-rank" type="number" min={1} label="Waterfall Priority Rank" value={priorityRank} onChange={(e) => setPriorityRank(e.target.value)} isMono />
              <Input id="unit-color" label="Tag Color Hex" value={colorHex} onChange={(e) => setColorHex(e.target.value)} isMono />
            </div>
            <Select label="Cashbox Routing" value={cashAccountId} options={cashOptions} onChange={setCashAccountId} />
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={isPending}>
            {isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
