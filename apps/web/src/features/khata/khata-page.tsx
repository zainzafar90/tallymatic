import { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import type { NavActionValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { Heading } from '../../components/ui/section-header';
import { CustomerStatementModal } from '../sales/customer-statement-modal';
import { InvoiceSliceCard } from './invoice-slice-card';
import { useKhataCustomerDetail, useKhataMutations, useKhataOverview } from './khata.queries';
import type { KhataOverviewResponse } from './khata.types';
import { KhataSummaryStrip } from './khata-summary-strip';
import { KhataDrawers } from './khata-drawers';
import { PartyHeader, type KhataDrawerKind } from './party-header';
import { PartyList } from './party-list';
import { PartyTimeline } from './party-timeline';
import { ReceiptsClaimsFeed } from './receipts-claims-feed';

export interface KhataPageProps {
  data: KhataOverviewResponse;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function KhataPage({ data, initialAction, actionSeq, onConsumeAction }: KhataPageProps) {
  const { t } = useTranslation('ledger');
  const [searchQuery, setSearchQuery] = useUrlParam('q', '');
  const [selectedId, setSelectedId] = useUrlParam('party', '');
  const [showZeroParam, setShowZeroParam] = useUrlParam('zero', '');
  const showZero = showZeroParam === '1';
  const [page, setPage] = useState(0);
  const debouncedSearch = useDebouncedValue(searchQuery, 180);
  const validSelectedId = UUID_RE.test(selectedId) ? selectedId : undefined;
  const pageQuery = useKhataOverview(true, {
    limit: PAGE_SIZE, offset: page * PAGE_SIZE, q: debouncedSearch, slim: true, showZero,
  });
  const viewData = pageQuery.data ?? data;
  const pageCustomer = validSelectedId ? viewData.customers.find((cust) => cust.id === validSelectedId) : undefined;
  const activeCustomerId = validSelectedId ?? viewData.customers[0]?.id;
  const detailQuery = useKhataCustomerDetail(activeCustomerId);
  const [isMobileDetailOpen, setIsMobileDetailOpen] = useState(false);
  const [drawer, setDrawer] = useState<KhataDrawerKind>('none');
  const [statementCustomerId, setStatementCustomerId] = useState<string | null>(null);
  const [invMonth, setInvMonth] = useState('');
  const [invPage, setInvPage] = useState(0);

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, showZero]);

  useEffect(() => {
    if (initialAction === 'new') {
      setDrawer('claim');
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  const { saleMutation, claimMutation } = useKhataMutations({
    onSuccessMessage: (msg) => {
      toast.success(msg);
      setDrawer('none');
    },
    onErrorMessage: (msg) => toast.error(msg),
  });

  const summaryCustomer = validSelectedId ? pageCustomer : viewData.customers[0];
  const activeCustomer = detailQuery.data?.customer ?? summaryCustomer;
  const filteredInvoices = useMemo(() => {
    const all = [...(activeCustomer?.invoices ?? [])].reverse();

    return invMonth ? all.filter((inv) => inv.invoiceDate.startsWith(invMonth)) : all;
  }, [activeCustomer, invMonth]);
  const pagedInvoices = filteredInvoices.slice(invPage * 15, (invPage + 1) * 15);

  useEffect(() => {
    setInvPage(0);
  }, [activeCustomer?.id, invMonth]);

  function handleSelectCustomer(customerId: string) {
    setSelectedId(customerId);
    setIsMobileDetailOpen(true);
    setDrawer('none');
  }

  return (
    <div className="space-y-6">
      <div className={cn(isMobileDetailOpen && 'max-lg:hidden')}>
        <Heading>{t('title')}</Heading>
        <div className="mt-5">
          <KhataSummaryStrip summary={viewData.summary} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className={cn('space-y-3 lg:col-span-4', isMobileDetailOpen && 'max-lg:hidden')}>
          <PartyList
            customers={viewData.customers}
            selectedId={activeCustomer?.id ?? ''}
            searchQuery={searchQuery}
            showZero={showZero}
            onSearchChange={setSearchQuery}
            onToggleZero={() => setShowZeroParam(showZero ? '' : '1')}
            onSelectCustomer={handleSelectCustomer}
          />
          <PaginationBar page={page} pageSize={PAGE_SIZE} total={viewData.totalCustomers ?? viewData.customers.length} onPageChange={setPage} />
        </div>

        {activeCustomer && (
          <section className={cn('space-y-4 pb-16 lg:col-span-8 lg:pb-0', !isMobileDetailOpen && 'max-lg:hidden')}>
            <PartyHeader
              customer={activeCustomer}
              orgName={viewData.org.name}
              onBackMobile={() => setIsMobileDetailOpen(false)}
              onOpenDrawer={(kind) => setDrawer(kind)}
              onOpenStatement={() => setStatementCustomerId(activeCustomer.id)}
            />
            <PartyTimeline customerId={activeCustomer.id} />
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {t('combinedBillsTitle')} ({filteredInvoices.length})
                </h3>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="month"
                    aria-label={t('filterBillsByMonth')}
                    value={invMonth}
                    onChange={(e) => setInvMonth(e.target.value)}
                    className="h-7 w-36 text-xs"
                  />
                  {invMonth && (
                    <Button size="xs" variant="outline" onClick={() => setInvMonth('')}>
                      {t('clearMonth')}
                    </Button>
                  )}
                </div>
              </div>
              {pagedInvoices.map((invoice) => (
                <InvoiceSliceCard key={invoice.id} invoice={invoice} businessUnits={viewData.businessUnits} />
              ))}
              <PaginationBar page={invPage} pageSize={15} total={filteredInvoices.length} onPageChange={setInvPage} />
            </div>
            <ReceiptsClaimsFeed receipts={activeCustomer.receipts} claims={activeCustomer.claims} />

            {/* Pinned mobile thumb bar above bottom tabs */}
            <div className="fixed inset-x-0 bottom-14 z-20 border-t border-zinc-950/10 bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden dark:border-white/10 dark:bg-zinc-900/95">
              <div className="grid grid-cols-2 gap-2.5">
                <Button variant="primary" onClick={() => setDrawer('tranche')} className="w-full">
                  <ArrowDownLeft className="size-4" />
                  <span className="truncate">{t('gotPayment')}</span>
                </Button>
                <Button variant="dark" onClick={() => setDrawer('sale')} className="w-full">
                  <Plus className="size-4" />
                  <span className="truncate">{t('newBill')}</span>
                </Button>
              </div>
            </div>
          </section>
        )}
      </div>

      {activeCustomer && (
        <KhataDrawers
          drawer={drawer}
          customer={activeCustomer}
          isDetailLoading={Boolean(activeCustomerId && detailQuery.isPending && !detailQuery.data)}
          today={viewData.today}
          businessUnits={viewData.businessUnits}
          mutations={{ saleMutation, claimMutation }}
          onClose={() => setDrawer('none')}
        />
      )}
      <CustomerStatementModal customerId={statementCustomerId} onClose={() => setStatementCustomerId(null)} />
    </div>
  );
}
