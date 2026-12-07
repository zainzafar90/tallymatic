import { useEffect, useMemo, useState } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDown, FilePlus2, Layers, Receipt, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { BatchInvoiceDrawer } from './batch-invoice-drawer';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { CreditOffsetDrawer, type CreditOffsetTarget } from './receipt-allocate-drawer';
import { SalesCreditDrawer } from './sales-credit-drawer';
import { SalesInvoiceRowActions } from './sales-invoice-row-actions';
import { useSalesRegister } from './sales-register.queries';

export interface SalesInvoicesPageProps {
  onNavigate: NavigateFn;
}

const PAGE_SIZE = 50;

export function SalesInvoicesPage({ onNavigate }: SalesInvoicesPageProps) {
  const { t } = useLocale();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [typeFilter, setTypeFilter] = useState<'all' | 'SI' | 'SC'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [printState, setPrintState] = useState<{ id: string; template: PrintTemplateKind } | null>(null);
  const [creditInvoiceId, setCreditInvoiceId] = useState<string | null>(null);
  const [offsetTarget, setOffsetTarget] = useState<CreditOffsetTarget | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  const debouncedSearch = useDebouncedValue(search, 180);
  const regQuery = useSalesRegister({ limit: PAGE_SIZE, offset: page * PAGE_SIZE, q: debouncedSearch, slim: true });
  const batchRegQuery = useSalesRegister(undefined, batchOpen);
  const smartQuery = useSmartSettings();

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch]);

  const defaultTpl = (smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const rows = regQuery.data?.invoices ?? [];
  const totalInvoices = regQuery.data?.totalInvoices ?? rows.length;

  const filtered = useMemo(
    () =>
      rows.filter((inv) => {
        if (typeFilter !== 'all' && inv.docType !== typeFilter) {
          return false;
        }

        if (statusFilter === 'open' && (inv.balanceDue <= 0 || inv.status === 'voided')) {
          return false;
        }

        return !(statusFilter === 'paid' && (inv.balanceDue > 0 || inv.status === 'voided'));
      }),
    [rows, typeFilter, statusFilter]
  );

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title="Failed to load sales invoices" error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending && !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading sales invoices...</div>;
  }

  const totalOpen = filtered.reduce(
    (acc, r) => acc + (r.docType === 'SI' && (r.status === 'approved' || r.status === 'partially_paid') ? r.balanceDue : 0),
    0
  );
  const customerOpenForOffset = offsetTarget
    ? rows.filter((r) => r.docType === 'SI' && r.customerId === offsetTarget.customerId && r.status !== 'voided' && r.balanceDue > 0)
    : [];

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Sales Invoices & Credit Notes"
        subtitle={`${totalInvoices.toLocaleString()} document(s) · Page Unpaid: ${formatCurrency(totalOpen, t.currencyPrefix)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => setBatchOpen(true)}>
              <Layers className="size-3.5" /> Batch Invoices
            </Button>
            <Button size="xs" variant="outline" onClick={() => onNavigate('record-receipt')}>
              <Receipt className="size-3.5" /> Record Receipt
            </Button>
            <Menu>
              <MenuButton className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-700/90 bg-emerald-600 px-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-500 sm:h-7 sm:text-xs">
                <FilePlus2 className="size-3.5" />
                <span>Create New</span>
                <ChevronDown className="size-3.5" />
              </MenuButton>
              <MenuItems
                anchor={{ to: 'bottom end', gap: 6, padding: 12 }}
                className="z-[60] w-52 rounded-xl border border-zinc-950/10 bg-white/95 p-1.5 shadow-xl ring-1 ring-zinc-950/5 backdrop-blur-xl focus:outline-none dark:border-white/10 dark:bg-zinc-900/95 dark:ring-white/10"
              >
                <MenuItem>
                  <button type="button" onClick={() => onNavigate('new-invoice')} className="block w-full cursor-pointer rounded-lg px-3 py-2 text-start text-xs font-medium text-zinc-800 data-focus:bg-zinc-950/5 dark:text-zinc-200 dark:data-focus:bg-white/10">
                    New Sales Invoice
                  </button>
                </MenuItem>
                <MenuItem>
                  <button type="button" onClick={() => setBatchOpen(true)} className="block w-full cursor-pointer rounded-lg px-3 py-2 text-start text-xs font-medium text-zinc-800 data-focus:bg-zinc-950/5 dark:text-zinc-200 dark:data-focus:bg-white/10">
                    Batch Sales Invoices
                  </button>
                </MenuItem>
                <MenuItem>
                  <button type="button" onClick={() => onNavigate('sales-pipeline', { action: 'new' })} className="block w-full cursor-pointer rounded-lg px-3 py-2 text-start text-xs font-medium text-zinc-800 data-focus:bg-zinc-950/5 dark:text-zinc-200 dark:data-focus:bg-white/10">
                    Quotation / Sales Order
                  </button>
                </MenuItem>
              </MenuItems>
            </Menu>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice # or customer..." hasLeadingIcon />
        </div>
        {([['all', 'All'], ['SI', 'Invoices'], ['SC', 'Credit Notes']] as const).map(([id, label]) => (
          <Button key={id} size="xs" variant={typeFilter === id ? 'dark' : 'outline'} onClick={() => setTypeFilter(id)}>
            {label}
          </Button>
        ))}
        {([['all', 'Any Status'], ['open', 'Unpaid'], ['paid', 'Settled']] as const).map(([id, label]) => (
          <Button key={id} size="xs" variant={statusFilter === id ? 'dark' : 'outline'} onClick={() => setStatusFilter(id)}>
            {label}
          </Button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3 text-start">Date / Number</th>
              <th className="px-4 py-3 text-start">Customer</th>
              <th className="px-4 py-3 text-start">Divisions</th>
              <th className="px-4 py-3 text-end">Total</th>
              <th className="px-4 py-3 text-end">Balance Due</th>
              <th className="px-4 py-3 text-start">Status</th>
              <th className="px-4 py-3 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {filtered.map((inv) => {
              const displayStatus = inv.status !== 'voided' && inv.balanceDue <= 0 ? 'settled' : inv.status;

              return (
                <tr key={inv.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${inv.status === 'voided' ? 'opacity-55' : ''}`}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <Badge color={inv.docType === 'SC' ? 'amber' : 'zinc'} className="px-1.5 py-0 text-[10px]">
                        {inv.docType === 'SC' ? 'Credit Note' : 'Invoice'}
                      </Badge>
                      <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{inv.invoiceNumber}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      <DateText value={inv.invoiceDate} /> · due <DateText value={inv.dueDate} />
                    </p>
                  </td>
                  <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{inv.customerName}</td>
                  <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400">{inv.divisions.join(', ') || 'General'}</td>
                  <td className="px-4 py-3 text-end"><Money amount={inv.total} prefix={t.currencyPrefix} className="text-zinc-950 dark:text-white" /></td>
                  <td className="px-4 py-3 text-end"><Money amount={inv.balanceDue} prefix={t.currencyPrefix} mode="signed" /></td>
                  <td className="px-4 py-3"><StatusBadge status={displayStatus} /></td>
                  <SalesInvoiceRowActions
                    invoice={inv}
                    defaultTpl={defaultTpl}
                    onPrint={(tpl) => setPrintState({ id: inv.id, template: tpl })}
                    onRecordReceipt={() => onNavigate('record-receipt', { customerId: inv.customerId, invoiceId: inv.id })}
                    onDuplicate={() => onNavigate('new-invoice', { invoiceId: inv.id })}
                    onIssueCredit={() => setCreditInvoiceId(inv.id)}
                    onOffsetCredit={() =>
                      setOffsetTarget({
                        creditId: inv.id,
                        creditNumber: inv.invoiceNumber,
                        customerId: inv.customerId,
                        customerName: inv.customerName,
                        availableCredit: Math.max(0, inv.total - inv.credited),
                        defaultDate: inv.invoiceDate,
                      })
                    }
                    onVoid={setVoidTarget}
                  />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalInvoices} onPageChange={setPage} />

      <InvoicePrintModal invoiceId={printState?.id ?? null} initialTemplate={printState?.template ?? defaultTpl} onClose={() => setPrintState(null)} />
      <SalesCreditDrawer key={creditInvoiceId ?? 'sc-drawer'} invoiceId={creditInvoiceId} onClose={() => setCreditInvoiceId(null)} onPosted={(creditId) => setPrintState({ id: creditId, template: defaultTpl })} />
      {batchOpen && batchRegQuery.data && <BatchInvoiceDrawer isOpen data={batchRegQuery.data} onClose={() => setBatchOpen(false)} />}
      <CreditOffsetDrawer key={offsetTarget?.creditId ?? 'co-drawer'} target={offsetTarget} openInvoices={customerOpenForOffset} currencyPrefix={t.currencyPrefix} onClose={() => setOffsetTarget(null)} />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-si'} target={voidTarget} onClose={() => setVoidTarget(null)} />
    </div>
  );
}
