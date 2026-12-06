import { useQuery } from '@tanstack/react-query';
import { Languages, Printer, Receipt, ShieldCheck } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Divider } from '../../components/ui/divider';
import { fetchPublicKhata } from './public-khata.api';

export interface PublicKhataPageProps {
  token: string;
}

export default function PublicKhataPage({ token }: PublicKhataPageProps) {
  const { t, cycleLocale } = useLocale();
  const khataQuery = useQuery({
    queryKey: ['public-khata', token],
    queryFn: () => fetchPublicKhata(token),
  });

  if (khataQuery.isLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Loading live Khata statement...
      </div>
    );
  }

  if (khataQuery.isError || !khataQuery.data) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 dark:bg-zinc-950">
        <div className="max-w-sm rounded-2xl border border-zinc-950/10 bg-white p-6 text-center shadow-sm dark:border-white/10 dark:bg-zinc-900">
          <p className="text-base font-semibold text-zinc-950 dark:text-white">
            Khata link not found
          </p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            This live statement link may have expired or been rotated by the shop.
          </p>
        </div>
      </div>
    );
  }

  const { shopName, party } = khataQuery.data;

  return (
    <div className="min-h-dvh bg-zinc-100 px-3 py-5 sm:px-6 sm:py-8 dark:bg-zinc-950">
      <div className="mx-auto max-w-2xl space-y-5 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-950/5 sm:p-8 dark:bg-zinc-900 dark:ring-white/10">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-xs font-bold text-white dark:bg-white dark:text-zinc-950">
                T
              </div>
              <p className="truncate text-base font-semibold text-zinc-950 dark:text-white">
                {shopName}
              </p>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <Badge color="emerald">
                <ShieldCheck className="size-3.5" /> Verified Live Statement
              </Badge>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">{party.accountNumber}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 print:hidden">
            <Button variant="outline" size="xs" onClick={cycleLocale} className="w-20">
              <Languages className="size-3.5 shrink-0" />
              <span>{t.shortLabel}</span>
            </Button>
            <Button variant="outline" size="xs" onClick={() => window.print()} className="w-20">
              <Printer className="size-3.5 shrink-0" />
              <span>Print</span>
            </Button>
          </div>
        </header>

        <Divider />

        <section className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Customer Account
            </p>
            <h1 className="mt-0.5 text-xl font-semibold text-zinc-950 dark:text-white">
              {party.businessName}
            </h1>
            <p dir="ltr" className="inline-block text-sm text-zinc-500 dark:text-zinc-400">
              {party.phone}
            </p>
          </div>

          <div className="text-end">
            <p className="flex h-6 items-center justify-end text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {t.openKhataBalance}
            </p>
            <p className="font-mono-num flex h-10 items-center justify-end text-3xl font-semibold text-emerald-600 dark:text-emerald-400">
              {formatCurrency(party.openReceivable, t.currencyPrefix)}
            </p>
          </div>
        </section>

        {party.openByUnit.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {party.openByUnit.map((unit) => (
              <div
                key={unit.unitId}
                className="rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/[4%]"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="size-2 rounded-full" style={{ backgroundColor: unit.colorHex }} />
                  {unit.unitName}
                </div>
                <p className="font-mono-num mt-1 text-base font-semibold text-zinc-950 dark:text-white">
                  {formatCurrency(unit.remaining, t.currencyPrefix)}
                </p>
              </div>
            ))}
          </div>
        )}

        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            {t.combinedBillsTitle}
          </h2>
          {party.invoices.map((inv) => (
            <div
              key={inv.id}
              className="rounded-xl border border-zinc-950/10 p-4 dark:border-white/10"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Receipt className="size-4 text-zinc-400" />
                  <span dir="ltr" className="font-mono-num text-sm font-semibold text-zinc-950 dark:text-white">
                    {inv.invoiceNumber}
                  </span>
                  <span dir="ltr" className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                    {inv.invoiceDate}
                  </span>
                  <Badge color={inv.status === 'paid' ? 'emerald' : 'amber'}>
                    {inv.status.replace('_', ' ')}
                  </Badge>
                </div>
                <span className="font-mono-num text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  Open {formatCurrency(inv.balanceDue, t.currencyPrefix)}
                </span>
              </div>

              <div className="mt-3 divide-y divide-zinc-950/5 border-t border-zinc-950/5 pt-2 text-xs dark:divide-white/5 dark:border-white/5">
                {inv.lines.map((line) => (
                  <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span className="text-zinc-800 dark:text-zinc-200">
                      {line.productName} × {line.qty}{' '}
                      <span className="text-zinc-500 dark:text-zinc-400">({line.businessUnitName})</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {line.claimExpiresAt && (
                        <Badge color="emerald">Claim until {line.claimExpiresAt}</Badge>
                      )}
                      <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
                        {formatCurrency(line.lineTotal, t.currencyPrefix)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            {t.trancheReceiptsTitle} ({party.receipts.length})
          </h2>
          {party.receipts.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">No payments recorded yet.</p>
          ) : (
            party.receipts.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/5 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-white/5 dark:bg-white/[4%]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span dir="ltr" className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                    {rec.voucherNo}
                  </span>
                  <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                    +{formatCurrency(rec.totalSettled, t.currencyPrefix)}
                  </span>
                  <span dir="ltr" className="font-mono-num text-zinc-500 dark:text-zinc-400">
                    {rec.paymentDate}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {rec.allocations.map((alloc) => (
                    <Badge key={`${rec.id}-${alloc.invoiceId}-${alloc.businessUnitId}`} color="zinc">
                      {alloc.businessUnitName}: {alloc.allocated.toLocaleString()}
                    </Badge>
                  ))}
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
