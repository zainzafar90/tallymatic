import { Plus, Trash2 } from 'lucide-react';
import type { SupplierBillLineRole } from '@tallymatic/shared';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { BillExpRow } from './supplier-bill-lines-section';

const ASSET_CATEGORIES = ['Equipment', 'Vehicles', 'Furniture & Fixtures', 'Computers & IT', 'Machinery', 'Buildings'].map(
  (c) => ({ value: c, label: c })
);

export interface SupplierBillExpenseRowsProps {
  expAccounts: Array<{ id: string; code: string; name: string }>;
  fixedAssetAccounts: Array<{ id: string; code: string; name: string }>;
  clearingAccountCode?: string;
  expRows: BillExpRow[];
  showTax: boolean;
  allowRoles: boolean;
  onAddExp: () => void;
  onUpdateExp: (idx: number, patch: Partial<BillExpRow>) => void;
  onRemoveExp: (idx: number) => void;
}

export function SupplierBillExpenseRows({
  expAccounts, fixedAssetAccounts, clearingAccountCode, expRows, showTax, allowRoles, onAddExp, onUpdateExp, onRemoveExp,
}: SupplierBillExpenseRowsProps) {
  const { t } = useTranslation(['purchases', 'common']);
  const roleOptions: Array<{ value: SupplierBillLineRole; label: string }> = [
    { value: 'expense', label: 'Expense' },
    { value: 'landed_cost_clearing', label: 'Landed Cost Clearing' },
    { value: 'fixed_asset', label: 'Fixed Asset' },
  ];

  function handleRoleChange(idx: number, nextRole: SupplierBillLineRole) {
    if (nextRole === 'landed_cost_clearing') {
      onUpdateExp(idx, { lineRole: nextRole, accountCode: clearingAccountCode ?? '' });

      return;
    }

    if (nextRole === 'fixed_asset') {
      onUpdateExp(idx, {
        lineRole: nextRole,
        accountCode: fixedAssetAccounts[0]?.code ?? '',
        assetCategory: 'Equipment',
        usefulLifeMonths: '60',
        depreciationMethod: 'slm',
        wdvRatePct: '',
      });

      return;
    }

    onUpdateExp(idx, { lineRole: nextRole, accountCode: '' });
  }

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('lines.expensesTitle')}</h3>
        <Button type="button" size="xs" variant="outline" className="shrink-0 whitespace-nowrap" onClick={onAddExp}>
          <Plus className="size-3.5" /> {t('lines.addExpense')}
        </Button>
      </div>
      {expRows.length === 0 ? (
        <p className="py-2 text-xs text-zinc-500">{t('lines.expenseHint')}</p>
      ) : (
        <div className="space-y-2.5">
          {expRows.map((row, idx) => {
            const role: SupplierBillLineRole = row.lineRole ?? 'expense';
            const accountPool = role === 'fixed_asset' ? fixedAssetAccounts : expAccounts;

            return (
              <div key={row.key} className="space-y-2 rounded-lg bg-zinc-50/70 p-3 dark:bg-white/[2%]">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
                  {allowRoles && (
                    <div className="md:col-span-2">
                      <Select label="Line Type" value={role} options={roleOptions} onChange={(v) => handleRoleChange(idx, v as SupplierBillLineRole)} />
                    </div>
                  )}
                  <div className={allowRoles ? 'md:col-span-3' : 'md:col-span-4'}>
                    {role === 'landed_cost_clearing' ? (
                      <Input label="Clearing Account" value="Landed Cost Clearing" disabled readOnly />
                    ) : (
                      <Select
                        searchable
                        label={role === 'fixed_asset' ? 'Asset Nominal' : t('lines.expenseAccount')}
                        placeholder={t('lines.searchExpenseAccount')}
                        value={row.accountCode}
                        options={accountPool.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))}
                        onChange={(accountCode) => onUpdateExp(idx, { accountCode })}
                      />
                    )}
                  </div>
                  <div className={allowRoles ? 'md:col-span-3' : 'md:col-span-4'}>
                    <Input label={t('common:fields.description')} placeholder={t('lines.descriptionPlaceholder')} value={row.description} onChange={(e) => onUpdateExp(idx, { description: e.target.value })} />
                  </div>
                  <div className="md:col-span-2">
                    <Input label={t('common:fields.amount')} value={row.amount} onChange={(e) => onUpdateExp(idx, { amount: e.target.value })} isMono />
                  </div>
                  {showTax && (
                    <div className="md:col-span-1">
                      <Input label={t('lines.taxPct')} type="number" min={0} max={100} value={row.taxRatePct} onChange={(e) => onUpdateExp(idx, { taxRatePct: e.target.value })} isMono />
                    </div>
                  )}
                  <div className="flex items-end justify-end md:col-span-1">
                    <Button type="button" size="xs" variant="outline" onClick={() => onRemoveExp(idx)}><Trash2 className="size-3.5" /></Button>
                  </div>
                </div>

                {role === 'fixed_asset' && (
                  <div className="grid grid-cols-2 gap-2 border-t border-zinc-950/5 pt-2 md:grid-cols-5 dark:border-white/5">
                    <Input label="Asset Code" placeholder="e.g. FA-010" value={row.assetCode ?? ''} onChange={(e) => onUpdateExp(idx, { assetCode: e.target.value })} isMono />
                    <Select label="Category" value={row.assetCategory ?? 'Equipment'} options={ASSET_CATEGORIES} onChange={(assetCategory) => onUpdateExp(idx, { assetCategory })} />
                    <Input label="Life (Months)" type="number" min={1} max={600} value={row.usefulLifeMonths ?? '60'} onChange={(e) => onUpdateExp(idx, { usefulLifeMonths: e.target.value })} isMono />
                    <Select
                      label="Method"
                      value={row.depreciationMethod ?? 'slm'}
                      options={[{ value: 'slm', label: 'Straight-Line (SLM)' }, { value: 'wdv', label: 'Written-Down (WDV)' }]}
                      onChange={(v) => onUpdateExp(idx, { depreciationMethod: v as 'slm' | 'wdv', wdvRatePct: v === 'wdv' ? (row.wdvRatePct || '20') : '' })}
                    />
                    {row.depreciationMethod === 'wdv' && (
                      <Input label="WDV % / yr" type="number" min={0.01} max={100} step="0.01" placeholder="20" value={row.wdvRatePct ?? ''} onChange={(e) => onUpdateExp(idx, { wdvRatePct: e.target.value })} isMono />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
