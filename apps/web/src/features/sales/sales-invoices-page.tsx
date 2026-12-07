import { useMemo, useState } from 'react';
import { ChevronDown, FilePlus2, Receipt, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { SalesInvoiceRowActions } from './sales-invoice-row-actions';
import { useSalesRegister } from './sales-register.queries';

export interface SalesInvoicesPageProps {
  onNavigate: (section: AppSection) => void;
}

export function SalesInvoicesPage({ onNavigate }: SalesInvoicesPageProps) {
  const { t } = useLocale();
  const regQuery = useSalesRegister();
  const smartQuery = useSmartSettings();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'SI' | 'SC'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [openActionRow, setOpenActionRow] = useState<string | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [printState, setPrintState] = useState<{ id: string; template: PrintTemplateKind } | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  const defaultTpl = (smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const rows = regQuery.data?.invoices ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    return rows.filter((inv) => {
      if (typeFilter !== 'all' && inv.docType !== typeFilter) {
        return false;
      }

      if (statusFilter === 'open' && (inv.balanceDue <= 0 || inv.status === 'voided')) {
        return false;
      }

      if (statusFilter === 'paid' && (inv.balanceDue > 0 || inv.status === 'voided')) {
        return false;
      }

      if (!q) {
        return true;
      }

      return inv.invoiceNumber.toLowerCase().includes(q) || inv.customerName.toLowerCase().includes(q);
    });
  }, [rows, search, typeFilter, statusFilter]);

  if (regQuery.isPending && !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading sales register...</div>;
  }

  const totalOpen = filtered.reduce((acc, r) => {
    const isPostedOpen = r.status === 'approved' || r.status === 'partially_paid';

    return acc + (r.docType === 'SI' && isPostedOpen ? r.balanceDue : 0);
  }, 0);

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Sales Invoices & Credits"
        subtitle={`${filtered.length} document(s) · Open Receivables: ${formatCurrency(totalOpen, t.currencyPrefix)}`}
        actions={
          <div className="relative flex items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => onNavigate('record-receipt')}>
              <Receipt className="size-3.5" /> Record Receipt
            </Button>
            <Button size="xs" variant="primary" onClick={() => setCreateMenuOpen((v) => !v)}>
              <FilePlus2 className="size-3.5" /> Create New <ChevronDown className="size-3.5" />
            </Button>
            {createMenuOpen && (
              <div className="absolute end-0 top-9 z-30 w-52 rounded-xl border border-zinc-950/10 bg-white p-1.5 shadow-xl dark:border-white/10 dark:bg-zinc-900">
                {[
                  { label: 'New Sales Invoice (SI)', section: 'new-invoice' as AppSection },
                  { label: 'Sales Credit Note / Return (SC)', section: 'sales-pipeline' as AppSection },
                  { label: 'Quotation / Sales Order', section: 'sales-pipeline' as AppSection },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      onNavigate(item.section);
                    }}
                    className="block w-full cursor-pointer rounded-lg px-3 py-2 text-start text-xs font-medium text-zinc-800 hover:bg-zinc-950/5 dark:text-zinc-200 dark:hover:bg-white/10"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice # or customer..." hasLeadingIcon />
        </div>
        {([
          ['all', 'All Docs'],
          ['SI', 'Invoices'],
          ['SC', 'Credits'],
        ] as const).map(([id, label]) => (
          <Button key={id} size="xs" variant={typeFilter === id ? 'dark' : 'outline'} onClick={() => setTypeFilter(id)}>
            {label}
          </Button>
        ))}
        {([
          ['all', 'Any Status'],
          ['open', 'Unpaid'],
          ['paid', 'Settled'],
        ] as const).map(([id, label]) => (
          <Button key={id} size="xs" variant={statusFilter === id ? 'dark' : 'outline'} onClick={() => setStatusFilter(id)}>
            {label}
          </Button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3">Date / Doc #</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Divisions</th>
              <th className="px-4 py-3 text-end">Total</th>
              <th className="px-4 py-3 text-end">Balance Due</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {filtered.map((inv) => (
              <tr key={inv.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${inv.status === 'voided' ? 'opacity-55' : ''}`}>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <Badge color={inv.docType === 'SC' ? 'amber' : 'zinc'} className="px-1.5 py-0 text-[10px]">{inv.docType}</Badge>
                    <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{inv.invoiceNumber}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-500">{inv.invoiceDate} · due {inv.dueDate}</p>
                </td>
                <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{inv.customerName}</td>
                <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400">{inv.divisions.join(', ') || 'General'}</td>
                <td className="font-mono-num px-4 py-3 text-end font-semibold text-zinc-950 dark:text-white">{formatCurrency(inv.total, t.currencyPrefix)}</td>
                <td className="font-mono-num px-4 py-3 text-end font-semibold text-emerald-700 dark:text-emerald-400">{formatCurrency(inv.balanceDue, t.currencyPrefix)}</td>
                <td className="px-4 py-3">
                  {inv.status === 'voided' ? (
                    <Badge color="rose">Voided</Badge>
                  ) : (
                    <Badge color={inv.balanceDue <= 0 ? 'emerald' : 'amber'}>{inv.balanceDue <= 0 ? 'Settled' : 'Open'}</Badge>
                  )}
                </td>
                <SalesInvoiceRowActions
                  invoice={inv}
                  isOpen={openActionRow === inv.id}
                  defaultTpl={defaultTpl}
                  onToggle={() => setOpenActionRow(openActionRow === inv.id ? null : inv.id)}
                  onPrint={(tpl) => {
                    setOpenActionRow(null);
                    setPrintState({ id: inv.id, template: tpl });
                  }}
                  onRecordReceipt={() => {
                    setOpenActionRow(null);
                    onNavigate('record-receipt');
                  }}
                  onVoid={(target) => {
                    setOpenActionRow(null);
                    setVoidTarget(target);
                  }}
                />
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <InvoicePrintModal invoiceId={printState?.id ?? null} initialTemplate={printState?.template ?? defaultTpl} onClose={() => setPrintState(null)} />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-si'} target={voidTarget} onClose={() => setVoidTarget(null)} />
    </div>
  );
}
