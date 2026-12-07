import type { WarrantyCapPolicy } from '@tallymatic/shared';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { MasterEntityTab } from './master-create-drawer';
import type {
  BusinessUnitMasterDto,
  CustomerMasterDto,
  EditableMasterRecord,
  MastersOverviewDto,
  ProductMasterDto,
  SupplierMasterDto,
} from './masters.types';

export interface MasterFormState {
  name: string;
  code: string;
  phone: string;
  termDays: string;
  creditOrSale: string;
  purchaseCost: string;
  lowStockThreshold: string;
  categoryId: string;
  supplierWarrantyDays: string;
  customerWarrantyDays: string;
  unitId: string;
  cashAccountId: string;
  priorityRank: string;
  colorHex: string;
  capPolicy: WarrantyCapPolicy;
}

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

export function buildInitialMasterState(
  entity: MasterEntityTab,
  data: MastersOverviewDto,
  rec?: EditableMasterRecord
): MasterFormState {
  const base: MasterFormState = {
    name: '', code: '', phone: '', termDays: '0', creditOrSale: '0', purchaseCost: '0',
    lowStockThreshold: '0', categoryId: '', supplierWarrantyDays: '90', customerWarrantyDays: '30',
    unitId: data.businessUnits[0]?.id ?? '', cashAccountId: '', priorityRank: '100',
    colorHex: '#0F766E', capPolicy: 'capped_by_supplier',
  };

  if (!rec) {
    return base;
  }

  if (entity === 'customers') {
    const c = rec as CustomerMasterDto;

    return { ...base, name: c.businessName, phone: c.phone ?? '', termDays: String(c.termDays), creditOrSale: String(c.creditLimit) };
  }

  if (entity === 'suppliers') {
    const s = rec as SupplierMasterDto;

    return { ...base, name: s.businessName, phone: s.phone ?? '', termDays: String(s.termDays), supplierWarrantyDays: String(s.defaultSupplierWarrantyDays ?? 0) };
  }

  if (entity === 'products') {
    const p = rec as ProductMasterDto;

    return {
      ...base, name: p.name, code: p.code, creditOrSale: String(p.salePrice), purchaseCost: String(p.purchaseCost),
      lowStockThreshold: String(p.lowStockThreshold), categoryId: p.categoryId ?? '',
      unitId: p.defaultBusinessUnitId ?? base.unitId, capPolicy: p.warrantyCapPolicy,
      supplierWarrantyDays: String(p.defaultSupplierWarrantyDays ?? 0), customerWarrantyDays: String(p.defaultCustomerWarrantyDays ?? 0),
    };
  }

  const u = rec as BusinessUnitMasterDto;

  return { ...base, name: u.name, code: u.code, priorityRank: String(u.priorityRank), colorHex: u.colorHex, cashAccountId: u.defaultCashAccountId ?? '' };
}

export interface MasterFormFieldsProps {
  entity: MasterEntityTab;
  data: MastersOverviewDto;
  form: MasterFormState;
  onChange: <K extends keyof MasterFormState>(key: K, value: MasterFormState[K]) => void;
}

export function MasterFormFields({ entity, data, form, onChange }: MasterFormFieldsProps) {
  const unitOptions = data.businessUnits.map((u) => ({ value: u.id, label: `${u.code} · ${u.name}` }));
  const categoryOptions = [
    { value: '', label: 'Uncategorized' },
    ...(data.categories ?? [])
      .filter((c) => c.status === 'active' || c.id === form.categoryId)
      .map((c) => ({ value: c.id, label: c.name })),
  ];
  const cashOptions = [
    { value: '', label: 'Shared Shop Till (230990 Clearing)' },
    ...data.bankAccounts
      .filter((acct) => acct.allowPaymentReceipt)
      .map((acct) => ({ value: acct.id, label: `${acct.code} · ${acct.name}` })),
  ];

  return (
    <>
      <Input id="master-name" label={NAME_LABELS[entity]} value={form.name} onChange={(e) => onChange('name', e.target.value)} required />

      {(entity === 'products' || entity === 'units') && (
        <Input
          id="master-code"
          label={entity === 'units' ? 'Short Code (e.g. SOL, BAT)' : 'SKU / Code (optional)'}
          value={form.code}
          onChange={(e) => onChange('code', e.target.value)}
          required={entity === 'units'}
        />
      )}

      {(entity === 'customers' || entity === 'suppliers') && (
        <div className="grid grid-cols-2 gap-3">
          <Input id="master-phone" label="Phone / WhatsApp" value={form.phone} onChange={(e) => onChange('phone', e.target.value)} />
          <Input id="master-terms" type="number" min={0} label="Credit Terms (days)" value={form.termDays} onChange={(e) => onChange('termDays', e.target.value)} isMono />
        </div>
      )}

      {entity === 'customers' && (
        <Input id="master-credit" label="Credit Limit (PKR)" value={form.creditOrSale} onChange={(e) => onChange('creditOrSale', e.target.value)} isMono />
      )}

      {entity === 'suppliers' && (
        <Input id="master-sup-warr" type="number" min={0} label="Default Supplier Shelf-Warranty (days)" value={form.supplierWarrantyDays} onChange={(e) => onChange('supplierWarrantyDays', e.target.value)} isMono />
      )}

      {entity === 'products' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Input id="prod-sale" label="Sale Price (PKR)" value={form.creditOrSale} onChange={(e) => onChange('creditOrSale', e.target.value)} isMono />
            <Input id="prod-cost" label="Purchase Cost (PKR)" value={form.purchaseCost} onChange={(e) => onChange('purchaseCost', e.target.value)} isMono />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select label="Category" value={form.categoryId} options={categoryOptions} onChange={(v) => onChange('categoryId', v)} />
            <Input id="prod-low-stock" type="number" min={0} label="Low Stock Alert Qty" value={form.lowStockThreshold} onChange={(e) => onChange('lowStockThreshold', e.target.value)} isMono />
          </div>
          <Select label="Business Unit" value={form.unitId} options={unitOptions} onChange={(v) => onChange('unitId', v)} />
          <Select label="Warranty Cap Policy" value={form.capPolicy} options={CAP_POLICY_OPTIONS} onChange={(v) => onChange('capPolicy', v as WarrantyCapPolicy)} />
          <div className="grid grid-cols-2 gap-3">
            <Input id="prod-sup-w" type="number" min={0} label="Supplier Warranty (days)" value={form.supplierWarrantyDays} onChange={(e) => onChange('supplierWarrantyDays', e.target.value)} isMono />
            <Input id="prod-cus-w" type="number" min={0} label="Customer Warranty (days)" value={form.customerWarrantyDays} onChange={(e) => onChange('customerWarrantyDays', e.target.value)} isMono />
          </div>
        </>
      )}

      {entity === 'units' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Input id="unit-rank" type="number" min={1} label="Waterfall Priority Rank" value={form.priorityRank} onChange={(e) => onChange('priorityRank', e.target.value)} isMono />
            <Input id="unit-color" label="Tag Color Hex" value={form.colorHex} onChange={(e) => onChange('colorHex', e.target.value)} isMono />
          </div>
          <Select label="Cashbox Routing" value={form.cashAccountId} options={cashOptions} onChange={(v) => onChange('cashAccountId', v)} />
        </>
      )}
    </>
  );
}
