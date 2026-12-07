import { CheckCircle2 } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import type { SettleRmaPayload } from './shelf-warranty.api';
import type { ShelfWarrantyClaimItem } from './shelf-warranty.types';

export interface SupplierRmaQueueProps {
  claims: ShelfWarrantyClaimItem[];
  today: string;
  isSettling: boolean;
  onSettleRma: (payload: SettleRmaPayload) => void;
}

export function SupplierRmaQueue({
  claims,
  today,
  isSettling,
  onSettleRma,
}: SupplierRmaQueueProps) {
  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Customer Warranty Claims &amp; Supplier Recovery ({claims.length})
      </h3>
      {claims.length === 0 ? (
        <p className="mt-3 text-base/7 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
          No warranty claims logged yet. Open <strong>Khata & Counter</strong> and log a claim on any invoice to watch defective items move into Quarantine Claim Stock (230102) and queue here.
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
                  <Badge color="amber">{claim.supplierRmaStatus.replace(/_/g, ' ')}</Badge>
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
                    Supplier Replaced Stock
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isSettling}
                    onClick={() =>
                      onSettleRma({ claimId: claim.id, settledDate: today, outcome: 'supplier_credit' })
                    }
                  >
                    Supplier Credit Note
                  </Button>
                  <Button
                    variant="dangerOutline"
                    size="sm"
                    disabled={isSettling}
                    onClick={() =>
                      onSettleRma({ claimId: claim.id, settledDate: today, outcome: 'written_off' })
                    }
                  >
                    Write Off Loss
                  </Button>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-4" /> Closed
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
