import { useState } from 'react';
import { Download, Landmark, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import { TaxActionDrawer, type TaxActionKind } from './tax-action-drawer';
import { useIrisAnnexH1, useIrisAnnexJ, useTaxMutations, useTaxOverview } from './tax.queries';

export function TaxPage() {
  const [drawerKind, setDrawerKind] = useState<TaxActionKind | null>(null);
  const [activeAnnex, setActiveAnnex] = useState<'H1' | 'J'>('H1');
  const { t } = useLocale();
  const taxQuery = useTaxOverview();
  const h1Query = useIrisAnnexH1();
  const jQuery = useIrisAnnexJ();
  const { updateRate } = useTaxMutations();

  async function handleToggleRate(id: string, status: string) {
    const next = status === 'active' ? 'inactive' : 'active';

    try {
      await updateRate.mutateAsync({ id, payload: { status: next } });
      toast.success(`Tax rate marked ${next}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  if (taxQuery.isPending && !taxQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading tax & IRIS workspace...</div>;
  }

  if (taxQuery.isError || !taxQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load tax compliance overview.
      </div>
    );
  }

  const data = taxQuery.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Tax Rates & FBR Filing"
        subtitle="Manage Sales Tax, Further Tax, Withholding Tax remittances, and FBR Annex H1 / J return exports."
        badge={<Badge color="zinc">FBR Digital Invoicing: {data.organization.fiscalMode === 'sandbox' ? 'Test Mode' : data.organization.fiscalMode.toUpperCase()}</Badge>}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('wht_remit')}>
              <Landmark className="size-4" />
              <span>Pay Withholding Tax to FBR</span>
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('rate')}>
              <Plus className="size-4" />
              <span>Add Tax Rate</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Sales Tax Collected', value: formatCurrency(data.summary.outputGst, t.currencyPrefix), cls: 'text-zinc-950 dark:text-white' },
          { label: 'Purchase Tax Credit', value: formatCurrency(data.summary.inputGst, t.currencyPrefix), cls: 'text-zinc-950 dark:text-white' },
          {
            label: 'Net Sales Tax Payable',
            value: formatCurrency(data.summary.netGstPayable, t.currencyPrefix),
            cls: data.summary.netGstPayable > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400',
          },
          {
            label: 'Withholding Tax Payable',
            value: formatCurrency(data.summary.whtPayable, t.currencyPrefix),
            cls: data.summary.whtPayable > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400',
          },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{card.label}</p>
            <p className={`mt-1 font-mono-num text-lg font-bold ${card.cls}`}>{card.value}</p>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Configured Tax Rates</h3>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
            <thead className="bg-zinc-50 text-xs font-semibold uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">Type</th>
                <th className="px-4 py-2.5 text-start">Code</th>
                <th className="px-4 py-2.5 text-start">Name</th>
                <th className="px-4 py-2.5 text-end">Rate %</th>
                <th className="px-4 py-2.5 text-end">Non-Filer +</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.rates.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-5 text-center text-xs text-zinc-500">
                    No custom tax rates configured yet. Click &ldquo;Add Tax Rate&rdquo; to define GST, ADT, FED, or WHT slabs.
                  </td>
                </tr>
              ) : (
                data.rates.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5"><Badge color="zinc">{r.taxType}</Badge></td>
                    <td className="px-4 py-2.5 font-mono-num text-xs font-semibold">{r.code}</td>
                    <td className="px-4 py-2.5 text-xs">{r.name}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num text-xs">{r.ratePct}%</td>
                    <td className="px-4 py-2.5 text-end font-mono-num text-xs">
                      {r.additionalRatePct > 0 ? `+${r.additionalRatePct}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5"><StatusBadge status={r.status} /></td>
                    <td className="px-4 py-2.5 text-end">
                      <Button size="xs" variant="outline" disabled={updateRate.isPending} onClick={() => void handleToggleRate(r.id, r.status)}>
                        {r.status === 'active' ? 'Archive' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
            <Button size="xs" variant={activeAnnex === 'H1' ? 'dark' : 'ghost'} onClick={() => setActiveAnnex('H1')}>
              IRIS Annex H1 (Sales/Stock)
            </Button>
            <Button size="xs" variant={activeAnnex === 'J' ? 'dark' : 'ghost'} onClick={() => setActiveAnnex('J')}>
              IRIS Annex J (Purchases & WHT)
            </Button>
          </div>
          <a
            href={activeAnnex === 'H1' ? '/api/tax/iris/annex-h1?format=csv' : '/api/tax/iris/annex-j?format=csv'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-950/10 px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-white/15 dark:text-zinc-200 dark:hover:bg-white/5"
          >
            <Download className="size-3.5" />
            <span>Export Annex {activeAnnex} CSV</span>
          </a>
        </div>

        <TableContainer>
          {activeAnnex === 'H1' ? (
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5 text-start">HS Code</th>
                  <th className="px-3 py-2.5 text-start">Product</th>
                  <th className="px-3 py-2.5 text-end">Purchased</th>
                  <th className="px-3 py-2.5 text-end">Sold</th>
                  <th className="px-3 py-2.5 text-end">Closing</th>
                  <th className="px-3 py-2.5 text-end">Taxable Sales</th>
                  <th className="px-3 py-2.5 text-end">Output GST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {(h1Query.data?.rows ?? []).map((row) => (
                  <tr key={row.productCode}>
                    <td className="px-3 py-2.5 font-mono-num text-zinc-500">{row.hsCode}</td>
                    <td className="px-3 py-2.5 font-medium">{row.productName}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{row.purchasedQty}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{row.soldQty}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{row.closingQty}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{formatCurrency(row.soldTaxableValue, t.currencyPrefix)}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{formatCurrency(row.outputSalesTax, t.currencyPrefix)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5 text-start">Supplier</th>
                  <th className="px-3 py-2.5 text-start">NTN</th>
                  <th className="px-3 py-2.5 text-start">Status</th>
                  <th className="px-3 py-2.5 text-end">Bills</th>
                  <th className="px-3 py-2.5 text-end">Taxable Purchases</th>
                  <th className="px-3 py-2.5 text-end">Input GST</th>
                  <th className="px-3 py-2.5 text-end">WHT Withheld</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {(jQuery.data?.rows ?? []).map((row) => (
                  <tr key={row.supplierCode}>
                    <td className="px-3 py-2.5 font-medium">{row.supplierName}</td>
                    <td className="px-3 py-2.5 font-mono-num text-zinc-500">{row.ntn}</td>
                    <td className="px-3 py-2.5"><Badge color={row.filerStatus === 'Filer' ? 'emerald' : 'amber'}>{row.filerStatus}</Badge></td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{row.billCount}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{formatCurrency(row.taxablePurchases, t.currencyPrefix)}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{formatCurrency(row.inputSalesTax, t.currencyPrefix)}</td>
                    <td className="px-3 py-2.5 text-end font-mono-num">{formatCurrency(row.whtWithheld, t.currencyPrefix)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </TableContainer>
      </div>

      <TaxActionDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
    </div>
  );
}
