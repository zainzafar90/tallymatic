import { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { Heading } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { CombinedSaleDrawer } from './combined-sale-drawer';
import { InvoiceSliceCard } from './invoice-slice-card';
import { useKhataMutations, useKhataOverview } from './khata.queries';
import type { KhataOverviewResponse } from './khata.types';
import { KhataSummaryStrip } from './khata-summary-strip';
import { LiveKhataSharePanel } from './live-khata-share-panel';
import { PartyHeader, type KhataDrawerKind } from './party-header';
import { PartyList } from './party-list';
import { ReceiptsClaimsFeed } from './receipts-claims-feed';
import { TranchePaymentDrawer } from './tranche-payment-drawer';
import { buildWhatsAppReminderUrl } from './tranche-preview';
import { WarrantyClaimDrawer } from './warranty-claim-drawer';

export interface KhataPageProps {
  data: KhataOverviewResponse;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function KhataPage({ data, initialAction, actionSeq, onConsumeAction }: KhataPageProps) {
  const { t } = useLocale();
  const [searchQuery, setSearchQuery] = useUrlParam('q', '');
  const [selectedId, setSelectedId] = useUrlParam('party', '');
  const [page, setPage] = useState(0);
  const debouncedSearch = useDebouncedValue(searchQuery, 180);
  const validSelectedId = UUID_RE.test(selectedId) ? selectedId : undefined;
  const pageQuery = useKhataOverview(true, {
    limit: PAGE_SIZE, offset: page * PAGE_SIZE, q: debouncedSearch, slim: true,
  });
  const viewData = pageQuery.data ?? data;
  const pageCustomer = validSelectedId ? viewData.customers.find((cust) => cust.id === validSelectedId) : undefined;
  const deepLinkQuery = useKhataOverview(Boolean(validSelectedId && !pageCustomer), {
    limit: 1, slim: true, customerId: validSelectedId,
  });
  const [isMobileDetailOpen, setIsMobileDetailOpen] = useState(false);
  const [drawer, setDrawer] = useState<KhataDrawerKind>('none');

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch]);

  useEffect(() => {
    if (initialAction === 'new') {
      setDrawer('claim');
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  const { trancheMutation, saleMutation, claimMutation } = useKhataMutations({
    onSuccessMessage: (msg) => {
      toast.success(msg);
      setDrawer('none');
    },
    onErrorMessage: (msg) => toast.error(msg),
  });

  const deepLinkedCustomer = validSelectedId
    ? deepLinkQuery.data?.customers.find((cust) => cust.id === validSelectedId)
    : undefined;
  const activeCustomer = validSelectedId ? (pageCustomer ?? deepLinkedCustomer) : viewData.customers[0];
  const openInvoices = useMemo(
    () => (activeCustomer?.invoices ?? []).filter((inv) => inv.balanceDue > 0),
    [activeCustomer]
  );

  function handleSelectCustomer(customerId: string) {
    setSelectedId(customerId);
    setIsMobileDetailOpen(true);
    setDrawer('none');
  }

  return (
    <div className="space-y-6">
      <div className={cn(isMobileDetailOpen && 'max-lg:hidden')}>
        <Heading>{t.navKhata}</Heading>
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
            onSearchChange={setSearchQuery}
            onSelectCustomer={handleSelectCustomer}
          />
          <PaginationBar page={page} pageSize={PAGE_SIZE} total={viewData.totalCustomers ?? viewData.customers.length} onPageChange={setPage} />
        </div>

        {activeCustomer && (
          <section className={cn('space-y-4 pb-16 lg:col-span-8 lg:pb-0', !isMobileDetailOpen && 'max-lg:hidden')}>
            <PartyHeader
              customer={activeCustomer}
              whatsAppUrl={buildWhatsAppReminderUrl(activeCustomer, viewData.org.name)}
              onBackMobile={() => setIsMobileDetailOpen(false)}
              onOpenDrawer={(kind) => setDrawer(kind)}
            />
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                {t.combinedBillsTitle}
              </h3>
              {activeCustomer.invoices.map((invoice) => (
                <InvoiceSliceCard key={invoice.id} invoice={invoice} businessUnits={viewData.businessUnits} />
              ))}
            </div>
            <ReceiptsClaimsFeed receipts={activeCustomer.receipts} claims={activeCustomer.claims} />

            {/* Mobile Easy Khata pinned 2-button thumb bar above bottom tabs */}
            <div className="fixed inset-x-0 bottom-14 z-20 border-t border-zinc-950/10 bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden dark:border-white/10 dark:bg-zinc-900/95">
              <div className="grid grid-cols-2 gap-2.5">
                <Button variant="primary" onClick={() => setDrawer('tranche')} className="w-full">
                  <ArrowDownLeft className="size-4" />
                  <span className="truncate">{t.gotPayment}</span>
                </Button>
                <Button variant="dark" onClick={() => setDrawer('sale')} className="w-full">
                  <Plus className="size-4" />
                  <span className="truncate">{t.newBill}</span>
                </Button>
              </div>
            </div>
          </section>
        )}
      </div>

      {activeCustomer && (
        <>
          <SheetDialog
            isOpen={drawer === 'tranche'}
            title={t.gotPayment}
            subtitle={`${activeCustomer.businessName} · Multi-Division Split`}
            onClose={() => setDrawer('none')}
          >
            <TranchePaymentDrawer
              key={`tranche-${activeCustomer.id}`}
              customerId={activeCustomer.id}
              openInvoices={openInvoices}
              today={data.today}
              isSubmitting={trancheMutation.isPending}
              onCancel={() => setDrawer('none')}
              onSubmit={(payload) => trancheMutation.mutate(payload)}
            />
          </SheetDialog>

          <SheetDialog
            isOpen={drawer === 'sale'}
            title={t.newBill}
            subtitle={`${activeCustomer.businessName} · Auto FIFO & Dual-Clock Lots`}
            size="xl"
            onClose={() => setDrawer('none')}
          >
            <CombinedSaleDrawer
              key={`sale-${activeCustomer.id}`}
              customerId={activeCustomer.id}
              today={viewData.today}
              businessUnits={viewData.businessUnits}
              isSubmitting={saleMutation.isPending}
              onCancel={() => setDrawer('none')}
              onSubmit={(payload) => saleMutation.mutate(payload)}
            />
          </SheetDialog>

          <SheetDialog
            isOpen={drawer === 'claim'}
            title={t.logClaim}
            subtitle={`${activeCustomer.businessName} · Quarantine Stock & Division Clearing`}
            onClose={() => setDrawer('none')}
          >
            <WarrantyClaimDrawer
              key={`claim-${activeCustomer.id}`}
              customerId={activeCustomer.id}
              invoices={activeCustomer.invoices}
              today={data.today}
              isSubmitting={claimMutation.isPending}
              onCancel={() => setDrawer('none')}
              onSubmit={(payload) => claimMutation.mutate(payload)}
            />
          </SheetDialog>

          <SheetDialog
            isOpen={drawer === 'share'}
            title={t.liveKhataLink}
            subtitle={activeCustomer.businessName}
            size="md"
            onClose={() => setDrawer('none')}
          >
            <LiveKhataSharePanel
              liveKhataToken={activeCustomer.liveKhataToken}
              onClose={() => setDrawer('none')}
            />
          </SheetDialog>
        </>
      )}
    </div>
  );
}
