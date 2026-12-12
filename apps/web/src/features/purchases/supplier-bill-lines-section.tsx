import { Plus, Trash2 } from 'lucide-react';
import type { SupplierBillLineRole } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Combobox } from '../../components/ui/combobox';
import type { PurchasesOverviewDto } from './purchases.types';
import { SupplierBillExpenseRows } from './supplier-bill-expense-rows';

export interface BillProdRow {
  key: string;
  productId: string;
  qty: string;
  unitCost: string;
  taxRatePct: string;
  lotCode: string;
  serialNumber?: string;
  warrantyDays: string;
  shelfExpiryDate?: string;
}

export interface BillExpRow {
  key: string;
  lineRole?: SupplierBillLineRole;
  accountCode: string;
  description: string;
  amount: string;
  taxRatePct: string;
  assetCode?: string;
  assetCategory?: string;
  usefulLifeMonths?: string;
  depreciationMethod?: 'slm' | 'wdv';
  wdvRatePct?: string;
}

export interface SupplierBillLinesProps {
  products: PurchasesOverviewDto['products'];
  expAccounts: Array<{ id: string; code: string; name: string }>;
  fixedAssetAccounts?: Array<{ id: string; code: string; name: string }>;
  clearingAccountCode?: string;
  allowLineRoles?: boolean;
  billCurrency?: string;
  basePreviewTotal?: number | null;
  prodRows: BillProdRow[];
  expRows: BillExpRow[];
  prodTotal: number;
  expTotal: number;
  currencyPrefix: string;
  showTax: boolean;
  showExpenses: boolean;
  onCreateProduct: (idx: number, query: string) => void;
  onAddProd: () => void;
  onUpdateProd: (idx: number, patch: Partial<BillProdRow>) => void;
  onRemoveProd: (idx: number) => void;
  onAddExp: () => void;
  onUpdateExp: (idx: number, patch: Partial<BillExpRow>) => void;
  onRemoveExp: (idx: number) => void;
}

export function SupplierBillLinesSection({
  products,
  expAccounts,
  fixedAssetAccounts = [],
  clearingAccountCode,
  allowLineRoles = false,
  billCurrency,
  basePreviewTotal,
  prodRows,
  expRows,
  prodTotal,
  expTotal,
  currencyPrefix,
  showTax,
  showExpenses,
  onCreateProduct,
  onAddProd,
  onUpdateProd,
  onRemoveProd,
  onAddExp,
  onUpdateExp,
  onRemoveExp,
}: SupplierBillLinesProps) {
  const { t } = useTranslation(['purchases', 'common']);
  const displayPrefix = billCurrency && billCurrency !== 'PKR' ? billCurrency : currencyPrefix;

  return (
    <>
      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('lines.productsTitle')}</h3>
          <Button type="button" size="xs" variant="outline" className="shrink-0 whitespace-nowrap" onClick={onAddProd}>
            <Plus className="size-3.5" /> {t('lines.addProduct')}
          </Button>
        </div>
        <div className="space-y-2.5">
          {prodRows.map((row, idx) => (
            <div key={row.key} className="grid grid-cols-1 gap-2 rounded-lg bg-zinc-50/70 p-3 md:grid-cols-12 dark:bg-white/[2%]">
              <div className="md:col-span-3">
                <Combobox
                  label={t('common:fields.product')}
                  placeholder={t('lines.searchProduct')}
                  value={row.productId}
                  options={products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, keywords: `${p.code} ${p.name}` }))}
                  createLabel={t('lines.addProductInline')}
                  onCreate={(q) => onCreateProduct(idx, q)}
                  onChange={(pid) => {
                    const chosen = products.find((p) => p.id === pid);
                    const isBaseCcy = !billCurrency || billCurrency === 'PKR';
                    const nextCost = isBaseCcy && chosen && chosen.purchaseCost > 0 ? String(chosen.purchaseCost) : row.unitCost;

                    onUpdateProd(idx, { productId: pid, unitCost: nextCost, serialNumber: '' });
                  }}
                />
              </div>
              <div className="md:col-span-1"><Input label={t('lines.qty')} type="number" min={0.0001} step="0.0001" inputMode="decimal" value={row.qty} onChange={(e) => onUpdateProd(idx, { qty: e.target.value })} isMono /></div>
              <div className="md:col-span-2"><Input label={t('lines.unitCost')} value={row.unitCost} onChange={(e) => onUpdateProd(idx, { unitCost: e.target.value })} isMono /></div>
              <div className="md:col-span-1"><Input label={t('lines.batch')} placeholder={t('lines.auto')} value={row.lotCode} onChange={(e) => onUpdateProd(idx, { lotCode: e.target.value })} isMono /></div>
              <div className="md:col-span-2"><Input label={t('lines.expiryOptional')} type="date" value={row.shelfExpiryDate ?? ''} onChange={(e) => onUpdateProd(idx, { shelfExpiryDate: e.target.value })} /></div>
              <div className="md:col-span-1"><Input label={t('lines.warrantyDays')} type="number" min={0} value={row.warrantyDays} onChange={(e) => onUpdateProd(idx, { warrantyDays: e.target.value })} isMono /></div>
              {showTax && <div className="md:col-span-1"><Input label={t('lines.taxPct')} type="number" min={0} max={100} value={row.taxRatePct} onChange={(e) => onUpdateProd(idx, { taxRatePct: e.target.value })} isMono /></div>}
              <div className="flex items-end justify-end md:col-span-1">
                <Button type="button" size="xs" variant="outline" onClick={() => onRemoveProd(idx)}><Trash2 className="size-3.5" /></Button>
              </div>
              <div className="md:col-span-3">
                <Input label={t('goods.serial')} value={row.serialNumber ?? ''} maxLength={120}
                  onChange={e => onUpdateProd(idx, { serialNumber: e.target.value })} isMono />
              </div>
            </div>
          ))}
        </div>
      </div>

      {showExpenses && (
        <SupplierBillExpenseRows
          expAccounts={expAccounts}
          fixedAssetAccounts={fixedAssetAccounts}
          clearingAccountCode={clearingAccountCode}
          expRows={expRows}
          showTax={showTax}
          allowRoles={allowLineRoles}
          onAddExp={onAddExp}
          onUpdateExp={onUpdateExp}
          onRemoveExp={onRemoveExp}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/10 bg-white px-4 py-3 text-sm dark:border-white/10 dark:bg-zinc-900/60">
        <span className="text-xs text-zinc-500">{t('lines.totals', { products: formatDisplayCurrency(prodTotal, displayPrefix), expenses: formatDisplayCurrency(expTotal, displayPrefix) })}</span>
        <div className="text-end">
          <span className="font-mono-num font-bold text-zinc-950 dark:text-white">{t('lines.billTotal', { total: formatDisplayCurrency(prodTotal + expTotal, displayPrefix) })}</span>
          {basePreviewTotal !== null && basePreviewTotal !== undefined && (
            <p className="font-mono-num text-[11px] text-zinc-500">≈ {formatDisplayCurrency(basePreviewTotal, currencyPrefix)}</p>
          )}
        </div>
      </div>
    </>
  );
}
