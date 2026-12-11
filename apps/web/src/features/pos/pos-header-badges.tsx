import { Printer, RefreshCw, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BranchPicker } from '../../app/branch-picker';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { PosShortcutsPopover } from './pos-shortcuts-popover';

export interface PosTaxSelectProps {
  taxRatePct: number;
  onTaxRateChange: (next: number) => void;
}

export function PosTaxSelect({ taxRatePct, onTaxRateChange }: PosTaxSelectProps) {
  const { t } = useTranslation('pos');

  return (
    <Select
      compact
      ariaLabel={t('page.taxRateLabel')}
      value={String(taxRatePct)}
      options={[
        { value: '0', label: t('page.tax.none') },
        { value: '18', label: t('page.tax.sales') },
        { value: '5', label: t('page.tax.reduced') },
      ]}
      className="w-32"
      onChange={(next) => onTaxRateChange(Number(next) || 0)}
    />
  );
}

export interface PosPageHeaderProps {
  showShortcuts: boolean;
  taxRatePct: number;
  isOffline: boolean;
  cartCount: number;
  offlineCount: number;
  isBusy: boolean;
  isSyncing: boolean;
  canReprint: boolean;
  onReprint: () => void;
  onTaxRateChange: (next: number) => void;
  onClearCart: () => void;
  onSync: () => void;
}

export function PosPageHeader({
  showShortcuts,
  taxRatePct,
  isOffline,
  cartCount,
  offlineCount,
  isBusy,
  isSyncing,
  canReprint,
  onReprint,
  onTaxRateChange,
  onClearCart,
  onSync,
}: PosPageHeaderProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-zinc-950/5 pb-2.5 dark:border-white/10">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <h1 className="text-base/6 font-semibold tracking-tight text-zinc-950 dark:text-white">
          {t('page.title')}
        </h1>
        <BranchPicker />
        {isOffline && (
          <Badge color="amber">
            <WifiOff className="size-3.5" />
            {t('page.offlineBadge')}
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PosTaxSelect taxRatePct={taxRatePct} onTaxRateChange={onTaxRateChange} />
        {canReprint && (
          <Button size="sm" variant="outline" data-pos-reprint="true" onClick={onReprint}>
            <Printer className="size-4" />
            <span>{t('receipt.lastReceipt')}</span>
          </Button>
        )}
        {cartCount > 0 && (
          <Button size="sm" variant="outline" disabled={isBusy} onClick={onClearCart}>
            {t('page.clearCart')}
          </Button>
        )}
        {offlineCount > 0 && (
          <Button size="sm" disabled={isBusy || isSyncing} onClick={onSync}>
            <RefreshCw className="size-4" />
            <span>{t('page.syncQueue', { count: offlineCount })}</span>
          </Button>
        )}
        {showShortcuts && <PosShortcutsPopover />}
      </div>
    </div>
  );
}
