import { useEffect, useMemo, useState } from 'react';
import { Banknote, FileText, Pencil, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { MasterCreateDrawer } from '../masters/master-create-drawer';
import { useMastersOverview } from '../masters/masters.queries';
import type { SupplierMasterDto } from '../masters/masters.types';
import { usePurchasesOverview } from './purchases.queries';
import { SupplierPaymentDrawer } from './supplier-payment-drawer';
import { SupplierStatementModal } from './supplier-statement-modal';

export interface PurchaseSuppliersPageProps {
  onNavigate: NavigateFn;
  initialSupplierId?: string;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;

export function PurchaseSuppliersPage({
  onNavigate,
  initialSupplierId,
  initialAction,
  actionSeq,
  onConsumeAction,
}: PurchaseSuppliersPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const purchQuery = usePurchasesOverview({ limit: 200, slim: true });
  const mastersQuery = useMastersOverview({ entity: 'suppliers', limit: 500 });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [statementId, setStatementId] = useState<string | null>(initialSupplierId ?? null);
  const [paySupplierId, setPaySupplierId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierMasterDto | null>(null);

  useEffect(() => {
    if (initialSupplierId) {
      setStatementId(initialSupplierId);
    }
  }, [initialSupplierId, actionSeq]);

  useEffect(() => {
    if (initialAction === 'new') {
      setEditingSupplier(null);
      setDrawerOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  const masterById = useMemo(
    () => new Map((mastersQuery.data?.suppliers ?? []).map((s) => [s.id, s])),
    [mastersQuery.data]
  );

  const suppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = purchQuery.data?.suppliers ?? [];

    if (!q) {
      return list;
    }

    return list.filter(
      (s) =>
        (s.businessName ?? '').toLowerCase().includes(q) ||
        (s.accountNumber ?? '').toLowerCase().includes(q) ||
        (s.phone ?? '').toLowerCase().includes(q)
    );
  }, [purchQuery.data, search]);
  const pagedSuppliers = suppliers.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [search]);

  if (purchQuery.isError && !purchQuery.data) {
    return (
      <QueryErrorState
        title={t('suppliers.loadFailed')}
        error={purchQuery.error}
        onRetry={() => void purchQuery.refetch()}
      />
    );
  }

  if (purchQuery.isPending && !purchQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('suppliers.loading')}</div>;
  }

  const totalPayables = suppliers.reduce((acc, s) => acc + s.balanceDue, 0);

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('suppliers.title')}
        subtitle={t('suppliers.subtitle', { count: suppliers.length, amount: formatDisplayCurrency(totalPayables, currencyPrefix) })}
        actions={
          <div className="flex items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => onNavigate('new-supplier-bill')}>
              {t('actions.newBillVi')}
            </Button>
            <Button
              size="xs"
              variant="primary"
              onClick={() => {
                setEditingSupplier(null);
                setDrawerOpen(true);
              }}
            >
              <Plus className="size-3.5" /> {t('actions.newSupplier')}
            </Button>
          </div>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('suppliers.searchPlaceholder')} hasLeadingIcon />
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3 text-start">{t('suppliers.columns.accountNo')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.supplier')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.phone')}</th>
              <th className="px-4 py-3 text-end">{t('suppliers.columns.payableBalance')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {pagedSuppliers.map((s) => {
              const masterRec = masterById.get(s.id);

              return (
                <tr key={s.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                  <td className="font-mono-num px-4 py-3 text-zinc-500">{s.accountNumber}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setStatementId(s.id)}
                      className="cursor-pointer font-semibold text-zinc-950 hover:text-emerald-700 hover:underline dark:text-white dark:hover:text-emerald-400"
                    >
                      {s.businessName}
                    </button>
                    <p className="text-[11px] text-zinc-500">
                      {t('suppliers.terms', { days: s.termDays, warranty: s.defaultSupplierWarrantyDays ?? 0 })}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{s.phone || '—'}</td>
                  <td className="px-4 py-3 text-end">
                    <Money amount={s.balanceDue} prefix={currencyPrefix} mode="signed" />
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      {masterRec && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setEditingSupplier(masterRec);
                            setDrawerOpen(true);
                          }}
                        >
                          <Pencil className="size-3" /> {t('common:actions.edit')}
                        </Button>
                      )}
                      <Button size="xs" variant="outline" onClick={() => setStatementId(s.id)}>
                        <FileText className="size-3" /> {t('actions.statement')}
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => setPaySupplierId(s.id)}>
                        <Banknote className="size-3" /> {t('actions.pay')}
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <PaginationBar page={page} pageSize={PAGE_SIZE} total={suppliers.length} onPageChange={setPage} />

      <SupplierStatementModal supplierId={statementId} onClose={() => setStatementId(null)} />
      {paySupplierId && purchQuery.data && (
        <SupplierPaymentDrawer
          key={`pay-${paySupplierId}`}
          isOpen
          data={purchQuery.data}
          initialSupplierId={paySupplierId}
          onClose={() => setPaySupplierId(null)}
        />
      )}
      {drawerOpen && mastersQuery.data && (
        <MasterCreateDrawer
          key={`sup-${editingSupplier?.id ?? 'new'}`}
          isOpen
          entity="suppliers"
          editRecord={editingSupplier ?? undefined}
          data={mastersQuery.data}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
