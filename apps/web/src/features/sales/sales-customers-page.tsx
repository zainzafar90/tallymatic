import { useEffect, useMemo, useState } from 'react';
import { FileText, Pencil, Plus, Receipt, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { MasterCreateDrawer } from '../masters/master-create-drawer';
import { useMastersOverview } from '../masters/masters.queries';
import type { CustomerMasterDto } from '../masters/masters.types';
import { CustomerStatementModal } from './customer-statement-modal';
import { useSalesCustomers } from './sales-register.queries';

export interface SalesCustomersPageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;

export function SalesCustomersPage({
  onNavigate,
  initialCustomerId,
  initialAction,
  actionSeq,
  onConsumeAction,
}: SalesCustomersPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const debouncedSearch = useDebouncedValue(search, 180);
  const [statementId, setStatementId] = useState<string | null>(initialCustomerId ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerMasterDto | null>(null);
  const custQuery = useSalesCustomers({ limit: PAGE_SIZE, offset: page * PAGE_SIZE, q: debouncedSearch });
  const mastersQuery = useMastersOverview({ entity: 'customers', limit: 500 }, createOpen || Boolean(editingCustomer));

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch]);

  useEffect(() => {
    if (initialCustomerId) {
      setStatementId(initialCustomerId);
    }
  }, [initialCustomerId, actionSeq]);

  useEffect(() => {
    if (initialAction === 'new') {
      setEditingCustomer(null);
      setCreateOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  const masterById = useMemo(
    () => new Map((mastersQuery.data?.customers ?? []).map((c) => [c.id, c])),
    [mastersQuery.data]
  );

  if (custQuery.isError && !custQuery.data) {
    return (
      <QueryErrorState
        title={t('customers.loadFailed')}
        error={custQuery.error}
        onRetry={() => void custQuery.refetch()}
      />
    );
  }

  if (custQuery.isPending && !custQuery.data) {
    return <PageSkeleton variant="table" label={t('customers.loading')} />;
  }

  const customers = custQuery.data?.customers ?? [];
  const totalCustomers = custQuery.data?.totalCustomers ?? customers.length;
  const totalOpen = custQuery.data?.totalOpenBalance ?? customers.reduce((a, b) => a + b.openBalance, 0);

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('customers.title')}
        subtitle={t('customers.subtitle', { count: totalCustomers, total: totalCustomers.toLocaleString(), balance: isolateLtr(formatDisplayCurrency(totalOpen, currencyPrefix)) })}
        actions={
          <Button
            size="xs"
            variant="primary"
            onClick={() => {
              setEditingCustomer(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="size-3.5" /> {t('customers.newCustomer')}
          </Button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('customers.searchPlaceholder')} hasLeadingIcon />
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3 text-start">{t('customers.columns.accountNo')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.customer')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.phone')}</th>
              <th className="px-4 py-3 text-end">{t('customers.columns.creditLimit')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.balance')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {customers.map((c) => {
              const masterRec = masterById.get(c.id);

              return (
                <tr key={c.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                  <td className="font-mono-num px-4 py-3 text-zinc-500">{c.accountNumber}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setStatementId(c.id)}
                      className="cursor-pointer font-semibold text-zinc-950 hover:text-emerald-700 hover:underline dark:text-white dark:hover:text-emerald-400"
                    >
                      {c.name}
                    </button>
                    <p className="text-[11px] text-zinc-500">{t('customers.term', { count: c.termDays })}</p>
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{c.phone || '—'}</td>
                  <td className="font-mono-num px-4 py-3 text-end text-zinc-600 dark:text-zinc-400">
                    {c.creditLimit > 0 ? formatDisplayCurrency(c.creditLimit, currencyPrefix) : '—'}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Money amount={c.openBalance} prefix={currencyPrefix} mode="party" />
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      {masterRec && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setEditingCustomer(masterRec);
                            setCreateOpen(true);
                          }}
                        >
                          <Pencil className="size-3" /> {t('common:actions.edit')}
                        </Button>
                      )}
                      <Button size="xs" variant="outline" onClick={() => setStatementId(c.id)}>
                        <FileText className="size-3" /> {t('customers.statement')}
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => onNavigate('record-receipt', { customerId: c.id })}>
                        <Receipt className="size-3" /> {t('customers.receipt')}
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalCustomers} onPageChange={setPage} />

      <CustomerStatementModal customerId={statementId} onClose={() => setStatementId(null)} />
      {createOpen && mastersQuery.data ? (
        <MasterCreateDrawer
          key={`cust-${editingCustomer?.id ?? 'new'}`}
          isOpen
          entity="customers"
          editRecord={editingCustomer ?? undefined}
          data={mastersQuery.data}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}
    </div>
  );
}
