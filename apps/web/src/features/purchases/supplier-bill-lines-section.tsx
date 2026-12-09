import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Combobox } from '../../components/ui/combobox';
import { Select } from '../../components/ui/select';
import type { PurchasesOverviewDto } from './purchases.types';

export interface BillProdRow {
  key: string;
  productId: string;
  qty: string;
  unitCost: string;
  taxRatePct: string;
  lotCode: string;
  warrantyDays: string;
  shelfExpiryDate?: string;
}

export interface BillExpRow {
  key: string;
  accountCode: string;
  description: string;
  amount: string;
  taxRatePct: string;
}

export interface SupplierBillLinesProps {
  products: PurchasesOverviewDto['products'];
  expAccounts: Array<{ id: string; code: string; name: string }>;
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

  return (
    <>
      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('lines.productsTitle')}</h3>
          <Button type="button" size="xs" variant="outline" onClick={onAddProd}>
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

                    onUpdateProd(idx, { productId: pid, unitCost: chosen && chosen.purchaseCost > 0 ? String(chosen.purchaseCost) : row.unitCost });
                  }}
                />
              </div>
              <div className="md:col-span-1"><Input label={t('lines.qty')} type="number" min={1} step="1" inputMode="numeric" value={row.qty} onChange={(e) => onUpdateProd(idx, { qty: e.target.value })} isMono /></div>
              <div className="md:col-span-2"><Input label={t('lines.unitCost')} value={row.unitCost} onChange={(e) => onUpdateProd(idx, { unitCost: e.target.value })} isMono /></div>
              <div className="md:col-span-1"><Input label={t('lines.batch')} placeholder={t('lines.auto')} value={row.lotCode} onChange={(e) => onUpdateProd(idx, { lotCode: e.target.value })} isMono /></div>
              <div className="md:col-span-2"><Input label={t('lines.expiryOptional')} type="date" value={row.shelfExpiryDate ?? ''} onChange={(e) => onUpdateProd(idx, { shelfExpiryDate: e.target.value })} /></div>
              <div className="md:col-span-1"><Input label={t('lines.warrantyDays')} type="number" min={0} value={row.warrantyDays} onChange={(e) => onUpdateProd(idx, { warrantyDays: e.target.value })} isMono /></div>
              {showTax && <div className="md:col-span-1"><Input label={t('lines.taxPct')} type="number" min={0} max={100} value={row.taxRatePct} onChange={(e) => onUpdateProd(idx, { taxRatePct: e.target.value })} isMono /></div>}
              <div className="flex items-end justify-end md:col-span-1">
                <Button type="button" size="xs" variant="outline" onClick={() => onRemoveProd(idx)}><Trash2 className="size-3.5" /></Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {showExpenses && (
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('lines.expensesTitle')}</h3>
            <Button type="button" size="xs" variant="outline" onClick={onAddExp}>
              <Plus className="size-3.5" /> {t('lines.addExpense')}
            </Button>
          </div>
          {expRows.length === 0 ? (
            <p className="py-2 text-xs text-zinc-500">{t('lines.expenseHint')}</p>
          ) : (
            <div className="space-y-2.5">
              {expRows.map((row, idx) => (
                <div key={row.key} className="grid grid-cols-1 gap-2 rounded-lg bg-zinc-50/70 p-3 md:grid-cols-12 dark:bg-white/[2%]">
                  <div className="md:col-span-4">
                    <Select
                      searchable
                      label={t('lines.expenseAccount')}
                      placeholder={t('lines.searchExpenseAccount')}
                      value={row.accountCode}
                      options={expAccounts.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))}
                      onChange={(accountCode) => onUpdateExp(idx, { accountCode })}
                    />
                  </div>
                  <div className="md:col-span-4"><Input label={t('common:fields.description')} placeholder={t('lines.descriptionPlaceholder')} value={row.description} onChange={(e) => onUpdateExp(idx, { description: e.target.value })} /></div>
                  <div className="md:col-span-2"><Input label={t('common:fields.amount')} value={row.amount} onChange={(e) => onUpdateExp(idx, { amount: e.target.value })} isMono /></div>
                  {showTax && <div className="md:col-span-1"><Input label={t('lines.taxPct')} type="number" min={0} max={100} value={row.taxRatePct} onChange={(e) => onUpdateExp(idx, { taxRatePct: e.target.value })} isMono /></div>}
                  <div className="flex items-end justify-end md:col-span-1">
                    <Button type="button" size="xs" variant="outline" onClick={() => onRemoveExp(idx)}><Trash2 className="size-3.5" /></Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-2 rounded-xl border border-zinc-950/10 bg-white px-4 py-3 text-sm dark:border-white/10 dark:bg-zinc-900/60">
        <span className="text-xs text-zinc-500">{t('lines.totals', { products: formatDisplayCurrency(prodTotal, currencyPrefix), expenses: formatDisplayCurrency(expTotal, currencyPrefix) })}</span>
        <span className="font-mono-num font-bold text-zinc-950 dark:text-white">{t('lines.billTotal', { total: formatDisplayCurrency(prodTotal + expTotal, currencyPrefix) })}</span>
      </div>
    </>
  );
}
