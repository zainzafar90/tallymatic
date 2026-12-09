import { AlertTriangle, Clock, PackageX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { LotWarrantyTable } from './lot-warranty-table';
import { QuarantineStockTable } from './quarantine-stock-table';
import { useSettleQuarantineLot, useSettleSupplierRma, useShelfWarranty } from './shelf-warranty.queries';
import { SupplierRmaQueue } from './supplier-rma-queue';
import { apiErrorMessage } from '../../app/api-error-message';

export interface ShelfWarrantyPageProps {
  today: string;
}

export function ShelfWarrantyPage({ today }: ShelfWarrantyPageProps) {
  const { t } = useTranslation(['warranty', 'common']);
  const claimsList = useUrlPagedList('c', 25);
  const shelfQuery = useShelfWarranty(claimsList.params);
  const settleMutation = useSettleSupplierRma();
  const settleLotMutation = useSettleQuarantineLot();

  if (shelfQuery.isError && !shelfQuery.data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>{t('page.loadFailed', { message: apiErrorMessage(shelfQuery.error) })}</span>
        <Button size="xs" variant="outline" onClick={() => void shelfQuery.refetch()}>
          {t('common:actions.retry')}
        </Button>
      </div>
    );
  }

  if (shelfQuery.isPending || !shelfQuery.data) {
    return (
      <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
        {t('page.loading')}
      </div>
    );
  }

  const sellableLots = shelfQuery.data.lots.filter((lot) => lot.warehouseType !== 'quarantine_claim');
  const quarantineLots = shelfQuery.data.lots.filter((lot) => lot.warehouseType === 'quarantine_claim');
  const expiredCount = sellableLots.filter((lot) => lot.severity === 'expired').length;
  const criticalCount = sellableLots.filter((lot) => lot.severity === 'critical_7d').length;
  const quarantineQty = quarantineLots.reduce((sum, lot) => sum + lot.qtyRemaining, 0);

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        actions={
          <>
            <Badge color="rose">
              <AlertTriangle className="size-3.5" />
              {t('page.badges.expired', { count: expiredCount })}
            </Badge>
            <Badge color="amber">
              <Clock className="size-3.5" />
              {t('page.badges.critical', { count: criticalCount })}
            </Badge>
            <Badge color="zinc">
              <PackageX className="size-3.5" />
              {t('page.badges.quarantine', { count: quarantineQty })}
            </Badge>
          </>
        }
      />

      <LotWarrantyTable lots={sellableLots} />

      <QuarantineStockTable
        lots={quarantineLots}
        today={today}
        isSettling={settleLotMutation.isPending}
        onSettleLot={(payload) =>
          settleLotMutation.mutate(payload, {
            onSuccess: (res) => toast.success(t('toast.quarantineSettled', { lotCode: res.lotCode, voucherNo: res.voucherNo })),
            onError: (err: Error) => toast.error(apiErrorMessage(err)),
          })
        }
      />

      <SupplierRmaQueue
        claims={shelfQuery.data.claims}
        total={shelfQuery.data.totalClaims}
        approvedTotal={shelfQuery.data.filteredApprovedTotal}
        list={claimsList}
        today={today}
        isSettling={settleMutation.isPending}
        onSettleRma={(payload) =>
          settleMutation.mutate(payload, {
            onSuccess: (res) => toast.success(t('toast.rmaSettled', { claimNumber: res.claimNumber })),
            onError: (err: Error) => toast.error(apiErrorMessage(err)),
          })
        }
      />
    </div>
  );
}
