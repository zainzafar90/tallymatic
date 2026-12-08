import { useState } from 'react';
import type { ParseKeys } from 'i18next';
import { Pencil, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { categoryLabel } from './accounting-labels';
import { AccountFormDrawer, type EditableAccountSeed } from './account-form-drawer';
import { useChartOfAccounts } from './accounts.queries';
import { apiErrorMessage } from '../../app/api-error-message';

type CoaTabKey = ParseKeys<['accounting', 'common']>;

const CATEGORY_TABS: Array<{ id: string; labelKey: CoaTabKey }> = [
  { id: 'all', labelKey: 'common:choices.all' },
  { id: 'asset', labelKey: 'tabs.assets' },
  { id: 'liability', labelKey: 'tabs.liabilities' },
  { id: 'equity', labelKey: 'tabs.equity' },
  { id: 'income', labelKey: 'tabs.income' },
  { id: 'expense', labelKey: 'tabs.expenses' },
];

export function CoaManagerPanel() {
  const { t } = useTranslation(['accounting', 'common']);
  const { currencyPrefix } = useLocale();
  const coaQuery = useChartOfAccounts();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<EditableAccountSeed | null>(null);

  if (coaQuery.isError) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>{t('coa.loadFailed', { message: apiErrorMessage(coaQuery.error) })}</span>
        <Button size="xs" variant="outline" onClick={() => void coaQuery.refetch()}>{t('common:actions.retry')}</Button>
      </div>
    );
  }

  if (coaQuery.isPending || !coaQuery.data) {
    return <div className="py-8 text-center text-sm text-zinc-500">{t('coa.loading')}</div>;
  }

  const data = coaQuery.data;
  const q = search.trim().toLowerCase();
  const rows = data.accounts.filter((a) => {
    if (category !== 'all' && a.category !== category) {
      return false;
    }

    if (!q) {
      return true;
    }

    return a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.sectionName.toLowerCase().includes(q);
  });

  function openCreate() {
    setEditing(null);
    setDrawerOpen(true);
  }

  function openEdit(seed: EditableAccountSeed) {
    setEditing(seed);
    setDrawerOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => (
            <Button
              key={tab.id}
              size="xs"
              variant={category === tab.id ? 'dark' : 'outline'}
              onClick={() => setCategory(tab.id)}
            >
              {t(tab.labelKey)}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-2 size-3.5 text-zinc-400" />
            <input
              type="search"
              aria-label={t('coa.searchAria')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('coa.searchPlaceholder')}
              className="h-8 w-52 rounded-lg border border-zinc-950/15 bg-white ps-8 pe-3 text-xs text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
            />
          </div>
          <Button size="sm" variant="primary" onClick={openCreate}>
            <Plus className="size-4" />
            <span>{t('coa.newAccount')}</span>
          </Button>
        </div>
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">{t('common:fields.code')}</th>
              <th className="px-4 py-2.5 text-start">{t('coa.columns.accountSection')}</th>
              <th className="px-4 py-2.5 text-start">{t('coa.columns.typeFlags')}</th>
              <th className="px-4 py-2.5 text-end">{t('coa.columns.liveBalance')}</th>
              <th className="px-4 py-2.5 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  {t('coa.empty')}
                </td>
              </tr>
            ) : (
              rows.map((acct) => (
                <tr key={acct.id} className={acct.status === 'inactive' ? 'opacity-50' : ''}>
                  <td className="px-4 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {acct.code}
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-zinc-950 dark:text-white">{acct.name}</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {acct.sectionCode} · {acct.sectionName}
                      {acct.bankName ? ` · ${acct.bankName}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge color="zinc">{categoryLabel(t, acct.category)}</Badge>
                      {acct.isBankOrCash && <Badge color="emerald">{t('coa.bankCash')}</Badge>}
                      {acct.isControlAccount && <Badge color="sky">{t('coa.control')}</Badge>}
                      {acct.status === 'inactive' && <Badge color="rose">{t('coa.inactive')}</Badge>}
                    </div>
                  </td>
                  <td className={`px-4 py-2.5 text-end font-mono-num font-semibold ${acct.balance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-950 dark:text-white'}`}>
                    {formatDisplayCurrency(acct.balance, currencyPrefix)}
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <Button size="xs" variant="outline" onClick={() => openEdit(acct)}>
                      <Pencil className="size-3" />
                      <span>{t('common:actions.edit')}</span>
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      {drawerOpen && (
        <AccountFormDrawer
          isOpen
          sections={data.sections}
          today={data.today}
          editing={editing}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
