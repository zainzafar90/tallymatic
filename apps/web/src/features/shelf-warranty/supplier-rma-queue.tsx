import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { UrlPagedList } from '../../app/use-url-paged-list';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { stockLotLabel } from '../sales/stock-lot-label';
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
  not_required: 'rma.status.notRequired',
  needs_review: 'rma.status.needsReview',
  customer_logged: 'rma.status.customerLogged',
};

const mapSupplierOption = (s: SearchPartyHit) => ({
  value: s.id,
  label: s.businessName,
  description: s.accountNumber,
});

export function SupplierRmaQueue({
  claims,
  total,
  approvedTotal,
  list,
  today,
  isSettling,
  onSettleRma,
}: SupplierRmaQueueProps) {
  const { t } = useTranslation(['warranty', 'ui', 'common']);
  const { currencyPrefix } = useLocale();
  const [serials, setSerials] = useState<Record<string, string>>({});
  const [notesByClaim, setNotesByClaim] = useState<Record<string, string>>({});
  const [supplierByClaim, setSupplierByClaim] = useState<Record<string, string>>({});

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
          {claims.map((claim) => {
            const pickedSupplierId = supplierByClaim[claim.id] || undefined;
            const notes = notesByClaim[claim.id] ?? '';
            const settlement = { claimId: claim.id, settledDate: today, supplierId: pickedSupplierId, notes: notes.trim() || undefined };
            const hasSupplier = Boolean(claim.supplierId || pickedSupplierId);

            return (
              <div key={claim.id} role="group" aria-label={claim.claimNumber} className="flex flex-wrap items-center justify-between gap-4 py-3.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-sm font-semibold text-zinc-950 dark:text-white">
                      {claim.claimNumber}
                    </span>
                    <Badge color="zinc">
                      {claim.productName} ({claim.businessUnitName})
                    </Badge>
                    <Badge color="zinc">{t('lots.units', { count: claim.qty })}</Badge>
                    <Badge color={claim.supplierName ? 'sky' : 'rose'}>
                      {claim.supplierName ?? t('rma.unassignedSupplier')}
                    </Badge>
                    <Badge color="amber">{rmaStatusLabel(claim.supplierRmaStatus)}</Badge>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    <DateText value={claim.claimDate} />
                    {claim.customerName && <> · {t('rma.customerMeta', { customer: claim.customerName })}</>}
                    {claim.sourceInvoiceNumber && <> · {t('rma.invoiceMeta', { invoice: claim.sourceInvoiceNumber })}</>}
                    {claim.eligibilitySummary && <> · {claim.eligibilitySummary}</>}
                  </p>
                  {(claim.lotCode || claim.serialNumber) && (
                    <p className="break-words text-xs font-medium">
                      {t('rma.original', { lot: stockLotLabel({ lotCode: claim.lotCode ?? '', serialNumber: claim.serialNumber }) })}
                    </p>
                  )}
                  {claim.replacementLots?.map(lot => (
                    <p key={lot.lotId} className="break-words text-xs font-medium text-emerald-800 dark:text-emerald-300">
                      {t('rma.issued', { lot: stockLotLabel(lot), qty: lot.qty })}
                    </p>
                  ))}
                  {claim.notes && claim.notes !== claim.reason && <p className="text-xs text-zinc-600 dark:text-zinc-300">{claim.notes}</p>}
                </div>

                {claim.supplierRmaStatus === 'open_with_supplier' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-48">
                      <Input
                        aria-label={t('common:fields.notes')}
                        placeholder={t('common:fields.notes')}
                        value={notes}
                        maxLength={500}
                        onChange={(event) => setNotesByClaim({ ...notesByClaim, [claim.id]: event.target.value })}
                      />
                    </div>
                    {!claim.supplierId && (
                      <div className="w-48">
                        <AsyncEntityCombobox<SearchPartyHit>
                          entityType="suppliers"
                          value={supplierByClaim[claim.id] ?? ''}
                          placeholder={t('rma.pickSupplier')}
                          mapOption={mapSupplierOption}
                          onSelect={(val) => setSupplierByClaim((prev) => ({ ...prev, [claim.id]: val }))}
                        />
                      </div>
                    )}
                    {claim.serialNumber && (
                      <Input label={t('rma.serial')} value={serials[claim.id] ?? ''} maxLength={120}
                        onChange={event => setSerials({ ...serials, [claim.id]: event.target.value })} />
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isSettling || Boolean(claim.serialNumber && !serials[claim.id]?.trim())}
                      onClick={() => onSettleRma({ ...settlement, outcome: 'supplier_replacement', replacementSerial: serials[claim.id]?.trim() })}
                    >
                      {t('rma.replaced')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isSettling || !hasSupplier}
                      title={!hasSupplier ? t('rma.pickSupplierFirst') : undefined}
                      onClick={() => onSettleRma({ ...settlement, outcome: 'supplier_credit' })}
                    >
                      {t('rma.creditNote')}
                    </Button>
                    <Button
                      variant="dangerOutline"
                      size="sm"
                      disabled={isSettling}
                      onClick={() => onSettleRma({ ...settlement, outcome: 'written_off' })}
                    >
                      {t('rma.writeOff')}
                    </Button>
                  </div>
                ) : !['needs_review', 'customer_logged'].includes(claim.supplierRmaStatus) && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="size-4" /> {t('rma.closed')}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="mt-3">
        <PaginationBar page={list.page} pageSize={list.pageSize} total={total} onPageChange={list.setPage} />
      </div>
    </div>
  );
}
