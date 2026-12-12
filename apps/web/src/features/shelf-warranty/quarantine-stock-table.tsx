import { useState } from 'react';
import { PackageX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Badge } from '../../components/ui/badge';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import type { SearchPartyHit } from '../masters/masters-search.api';
import type { RmaOutcome, SettleQuarantineLotPayload } from './shelf-warranty.api';
import type { ShelfWarrantyLotItem } from './shelf-warranty.types';

export interface QuarantineStockTableProps {
  lots: ShelfWarrantyLotItem[];
  today: string;
  isSettling: boolean;
  onSettleLot: (payload: SettleQuarantineLotPayload) => void;
}

const mapSupplierOption = (s: SearchPartyHit) => ({
  value: s.id,
  label: s.businessName,
  description: s.accountNumber,
});

export function QuarantineStockTable({ lots, today, isSettling, onSettleLot }: QuarantineStockTableProps) {
  const { t } = useTranslation('warranty');
  const { currencyPrefix } = useLocale();
  const [serials, setSerials] = useState<Record<string, string>>({});
  const [supplierByLot, setSupplierByLot] = useState<Record<string, string>>({});

  function triggerSettle(lot: ShelfWarrantyLotItem, outcome: RmaOutcome) {
    const pickedSupplierId = supplierByLot[lot.id] || undefined;

    onSettleLot({
      lotId: lot.id,
      replacementSerial: outcome === 'supplier_replacement' ? serials[lot.id]?.trim() : undefined,
      settledDate: today,
      outcome,
      supplierId: pickedSupplierId,
    });
  }

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <PackageX className="size-4 text-amber-600 dark:text-amber-400" />
          {t('quarantine.heading', { count: lots.length })}
        </h3>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('quarantine.subtitle')}</p>
      </div>

      {lots.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">{t('quarantine.empty')}</p>
      ) : (
        <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {lots.map((lot) => {
            const hasSupplier = Boolean(lot.supplierId || supplierByLot[lot.id]);
            const sourceLabel = lot.sourceDocNumber ?? lot.sourceDocType ?? '—';

            return (
              <div key={lot.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5 text-xs">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{lot.lotCode}{lot.serialNumber && ' · ' + lot.serialNumber}</span>
                    <Badge color="zinc">{lot.productName}</Badge>
                    <Badge color="amber">{t('lots.units', { count: lot.qtyRemaining })}</Badge>
                    <Badge color={lot.supplierId ? 'sky' : 'rose'}>
                      {lot.supplierId ? lot.supplierName : t('rma.unassignedSupplier')}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {lot.warehouseName ?? lot.businessUnitName} · {t('quarantine.sourceDoc', { doc: sourceLabel })} · <DateText value={lot.receivedDate} />
                    {lot.stockValue > 0 && (
                      <> · <span className="font-mono-num" dir="ltr">{formatDisplayCurrency(lot.stockValue, currencyPrefix)}</span></>
                    )}
                  </p>
                </div>

                {lot.linkedClaimOpen ? (
                  <Badge color="sky">
                    {t('quarantine.linkedClaimHint', { claimNumber: lot.linkedClaimNumber ?? '' })}
                  </Badge>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {!lot.supplierId && (
                      <div className="w-48">
                        <AsyncEntityCombobox<SearchPartyHit>
                          entityType="suppliers"
                          value={supplierByLot[lot.id] ?? ''}
                          placeholder={t('rma.pickSupplier')}
                          mapOption={mapSupplierOption}
                          onSelect={(val) => setSupplierByLot((prev) => ({ ...prev, [lot.id]: val }))}
                        />
                      </div>
                    )}
                    {lot.serialNumber && (
                      <Input label={t('rma.serial')} value={serials[lot.id] ?? ''} maxLength={120}
                        onChange={event => setSerials({ ...serials, [lot.id]: event.target.value })} />
                    )}
                    <Button variant="primary" size="xs" disabled={isSettling || Boolean(lot.serialNumber && !serials[lot.id]?.trim())} onClick={() => triggerSettle(lot, 'supplier_replacement')}>
                      {t('rma.replaced')}
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={isSettling || !hasSupplier}
                      title={!hasSupplier ? t('rma.pickSupplierFirst') : undefined}
                      onClick={() => triggerSettle(lot, 'supplier_credit')}
                    >
                      {t('rma.creditNote')}
                    </Button>
                    <Button variant="dangerOutline" size="xs" disabled={isSettling} onClick={() => triggerSettle(lot, 'written_off')}>
                      {t('rma.writeOff')}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
