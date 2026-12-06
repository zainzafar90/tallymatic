import { AlertTriangle, Clock, PackageX } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { LotWarrantyTable } from './lot-warranty-table';
import { useSettleSupplierRma, useShelfWarranty } from './shelf-warranty.queries';
import { SupplierRmaQueue } from './supplier-rma-queue';

export interface ShelfWarrantyPageProps {
  today: string;
}

export function ShelfWarrantyPage({ today }: ShelfWarrantyPageProps) {
  const { t } = useLocale();
  const shelfQuery = useShelfWarranty();
  const settleMutation = useSettleSupplierRma();

  if (shelfQuery.isError && !shelfQuery.data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load shelf-warranty board: {(shelfQuery.error as Error).message}</span>
        <Button size="xs" variant="outline" onClick={() => void shelfQuery.refetch()}>
          {t.retryLabel}
        </Button>
      </div>
    );
  }

  if (shelfQuery.isPending || !shelfQuery.data) {
    return (
      <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Loading stock lots...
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
        title="Dual-Clock Stock Lots & Supplier RMA"
        subtitle="Industry-agnostic lot protection: warns before sitting stock loses supplier claimability and auto-caps customer warranty at checkout."
        actions={
          <>
            <Badge color="rose">
              <AlertTriangle className="size-3.5" />
              Expired: {expiredCount}
            </Badge>
            <Badge color="amber">
              <Clock className="size-3.5" />
              Critical ≤7d: {criticalCount}
            </Badge>
            <Badge color="zinc">
              <PackageX className="size-3.5" />
              Quarantine: {quarantineQty} units
            </Badge>
          </>
        }
      />

      <LotWarrantyTable lots={sellableLots} />

      <SupplierRmaQueue
        claims={shelfQuery.data.claims}
        today={today}
        isSettling={settleMutation.isPending}
        onSettleRma={(payload) =>
          settleMutation.mutate(payload, {
            onSuccess: (res) => toast.success(`${t.toastRmaSettled}: ${res.claimNumber}`),
            onError: (err: Error) => toast.error(err.message),
          })
        }
      />
    </div>
  );
}
