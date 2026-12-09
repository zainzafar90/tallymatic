import { CheckCircle2 } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { UrlPagedList } from '../../app/use-url-paged-list';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import type { SettleRmaPayload } from './shelf-warranty.api';
import type { ShelfWarrantyClaimItem } from './shelf-warranty.types';

export interface SupplierRmaQueueProps {
  claims: ShelfWarrantyClaimItem[];
  total: number;
  approvedTotal: number;
  list: UrlPagedList;
  today: string;
  isSettling: boolean;
  onSettleRma: (payload: SettleRmaPayload) => void;
}

const RMA_STATUS_KEYS: Record<string, ParseKeys<'warranty'>> = {
  open_with_supplier: 'rma.status.openWithSupplier',
  unrecoverable: 'rma.status.unrecoverable',
  supplier_replacement: 'rma.status.supplierReplacement',
  supplier_credit: 'rma.status.supplierCredit',
  written_off: 'rma.status.writtenOff',
  customer_logged: 'rma.status.customerLogged',
};

export function SupplierRmaQueue({
  claims,
  total,
  approvedTotal,
  list,
  today,
  isSettling,
  onSettleRma,
}: SupplierRmaQueueProps) {
  const { t } = useTranslation(['warranty', 'ui']);
  const { currencyPrefix } = useLocale();

  function rmaStatusLabel(status: string): string {
    const key = RMA_STATUS_KEYS[status];

    return key ? t(key) : status.replace(/_/g, ' ');
  }

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('rma.heading', { count: total })}
        </h3>
        <ListSearchInput value={list.search} onChange={list.setSearch} />
      </div>
      <p className="mt-1 font-mono-num text-xs text-zinc-500">
        {t('ui:list.filteredTotal')}: {formatDisplayCurrency(approvedTotal, currencyPrefix)}
      </p>
      {claims.length === 0 ? (
        <p className="mt-3 text-base/7 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
          <Trans t={t} i18nKey="rma.empty" components={{ b: <strong /> }} />
        </p>
      ) : (
        <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {claims.map((claim) => (
            <div key={claim.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-num text-sm font-semibold text-zinc-950 dark:text-white">
                    {claim.claimNumber}
                  </span>
                  <Badge color="zinc">
                    {claim.productName} ({claim.businessUnitName})
                  </Badge>
                  <Badge color="amber">{rmaStatusLabel(claim.supplierRmaStatus)}</Badge>
                </div>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{claim.eligibilitySummary}</p>
              </div>

              {claim.supplierRmaStatus === 'open_with_supplier' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isSettling}
                    onClick={() =>
                      onSettleRma({ claimId: claim.id, settledDate: today, outcome: 'supplier_replacement' })
                    }
                  >
                    {t('rma.replaced')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isSettling}
                    onClick={() =>
                      onSettleRma({ claimId: claim.id, settledDate: today, outcome: 'supplier_credit' })
                    }
                  >
                    {t('rma.creditNote')}
                  </Button>
                  <Button
                    variant="dangerOutline"
                    size="sm"
                    disabled={isSettling}
                    onClick={() =>
                      onSettleRma({ claimId: claim.id, settledDate: today, outcome: 'written_off' })
                    }
                  >
                    {t('rma.writeOff')}
                  </Button>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-4" /> {t('rma.closed')}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="mt-3">
        <PaginationBar page={list.page} pageSize={list.pageSize} total={total} onPageChange={list.setPage} />
      </div>
    </div>
  );
}
