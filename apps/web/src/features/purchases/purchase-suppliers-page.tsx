import { useEffect, useState } from 'react';
import { Banknote, FileText, Pencil, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { SortableHeader } from '../../components/ui/sortable-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { PartyContact, PartyFilters, useDirectoryFilters, useDirectoryPagePending } from '../masters/directory-filters';
import { Money } from '../../components/ui/money';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { PartyMasterDrawer, type PartyEditorTarget } from '../masters/party-master-drawer';
import { useMasterCardPrint } from '../masters/use-master-card-print';
import { useSupplierDirectory } from '../masters/party-directory.api';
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

export function PurchaseSuppliersPage({
  onNavigate,
  initialSupplierId,
  initialAction,
  actionSeq,
  onConsumeAction,
}: PurchaseSuppliersPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const filters = useDirectoryFilters('party');
  const cards = useMasterCardPrint();
  const { list, sort } = filters;
  const [statementId, setStatementId] = useState<string | null>(initialSupplierId ?? null);
  const [paySupplierId, setPaySupplierId] = useState<string | null>(null);
  const [editor, setEditor] = useState<PartyEditorTarget | null>(null);
  const directory = useSupplierDirectory(filters.params);
  const purchQuery = usePurchasesOverview({ limit: 200, slim: true, supplierId: paySupplierId ?? undefined }, Boolean(paySupplierId));
  const pending = useDirectoryPagePending(list, directory.data?.totalSuppliers, directory.isPlaceholderData);

  useEffect(() => {
    if (initialSupplierId) {
      setStatementId(initialSupplierId);
    }
  }, [initialSupplierId, actionSeq]);

  useEffect(() => {
    if (initialAction === 'new') {
      setEditor({ mode: 'create' });
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (directory.isError && !directory.data) {
    return (
      <QueryErrorState
        title={t('suppliers.loadFailed')}
        error={directory.error}
        onRetry={() => void directory.refetch()}
      />
    );
  }

  if (directory.isPending && !directory.data) {
    return <PageSkeleton variant="table" label={t('suppliers.loading')} />;
  }

  const { suppliers, totalSuppliers, totalPayables, showBalance } = directory.data;

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('suppliers.title')}
        subtitle={showBalance
          ? t('suppliers.subtitle', { count: totalSuppliers, amount: formatDisplayCurrency(totalPayables, currencyPrefix) })
          : totalSuppliers.toLocaleString()}
        actions={
          <div className="flex items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => onNavigate('new-supplier-bill')}>
              {t('actions.newBillVi')}
            </Button>
            <Button
              size="xs"
              variant="primary"
              onClick={() => setEditor({ mode: 'create' })}
            >
              <Plus className="size-3.5" /> {t('actions.newSupplier')}
            </Button>
          </div>
        }
      />

      <PartyFilters filters={filters} placeholder={t('suppliers.searchPlaceholder')} balance={showBalance} />

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <SortableHeader {...sort} label={t('suppliers.columns.accountNo')} sortKey="code" />
              <SortableHeader {...sort} label={t('common:fields.supplier')} sortKey="name" />
              <SortableHeader {...sort} label={t('common:fields.phone')} sortKey="phone" />
              {showBalance && <SortableHeader {...sort} label={t('suppliers.columns.payableBalance')} sortKey="balance" align="end" />}
              <SortableHeader {...sort} label={t('common:fields.status')} sortKey="status" />
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody aria-busy={pending} className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {pending && <tr><td colSpan={6} className="px-4 py-3" role="status">{t('suppliers.loading')}</td></tr>}
            {!pending && suppliers.map((s) => (
              <tr key={s.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                <td className="px-4 py-3 text-zinc-500">
                  <span className="block font-mono-num">{s.accountNumber}</span>
                  {cards.button('suppliers', s.id, s.accountNumber)}
                </td>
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
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400"><PartyContact party={s} /></td>
                {showBalance && <td className="px-4 py-3 text-end"><Money amount={s.balanceDue} prefix={currencyPrefix} mode="signed" /></td>}
                <td className="px-4 py-3"><StatusBadge status={s.status} /></td>
                <td className="px-4 py-3 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <Button size="xs" variant="outline" onClick={() => setEditor({ mode: 'edit', id: s.id })}>
                      <Pencil className="size-3" /> {t('common:actions.edit')}
                    </Button>
                    <Button size="xs" variant="outline" onClick={() => setStatementId(s.id)}>
                      <FileText className="size-3" /> {t('actions.statement')}
                    </Button>
                    <Button size="xs" variant="outline" onClick={() => setPaySupplierId(s.id)}>
                      <Banknote className="size-3" /> {t('actions.pay')}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <PaginationBar page={list.page} pageSize={list.pageSize} total={totalSuppliers} onPageChange={list.setPage} />
      {cards.preview}

      <SupplierStatementModal supplierId={statementId} onClose={() => setStatementId(null)} />
      {paySupplierId && purchQuery.isError && <QueryErrorState title={t('suppliers.loadFailed')} error={purchQuery.error} onRetry={() => void purchQuery.refetch()} />}
      {paySupplierId && !purchQuery.isPlaceholderData && purchQuery.data && (
        <SupplierPaymentDrawer key={`pay-${paySupplierId}`} isOpen data={purchQuery.data} initialSupplierId={paySupplierId} onClose={() => setPaySupplierId(null)} />
      )}
      {editor && <PartyMasterDrawer entity="suppliers" target={editor} onClose={() => setEditor(null)} />}
    </div>
  );
}
