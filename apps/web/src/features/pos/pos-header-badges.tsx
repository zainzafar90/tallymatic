import { CloudOff, MapPin, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BranchOption } from '../../app/active-branch';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { PosShortcutsPopover } from './pos-shortcuts-popover';

export interface PosHeaderBadgesProps {
  simulateOffline: boolean;
  branch: BranchOption | null;
}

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

export interface PosHeaderActionsProps {
  taxRatePct: number;
  simulateOffline: boolean;
  cartCount: number;
  offlineCount: number;
  isBusy: boolean;
  isSyncing: boolean;
  onTaxRateChange: (next: number) => void;
  onToggleOffline: () => void;
  onClearCart: () => void;
  onSync: () => void;
}

export function PosHeaderActions({
  taxRatePct,
  simulateOffline,
  cartCount,
  offlineCount,
  isBusy,
  isSyncing,
  onTaxRateChange,
  onToggleOffline,
  onClearCart,
  onSync,
}: PosHeaderActionsProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="flex flex-wrap items-center gap-2">
      <PosTaxSelect taxRatePct={taxRatePct} onTaxRateChange={onTaxRateChange} />
      <Button size="sm" variant="outline" onClick={onToggleOffline}>
        <CloudOff className="size-4" />
        <span>{simulateOffline ? t('page.goOnline') : t('page.offlineMode')}</span>
      </Button>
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
      <PosShortcutsPopover />
    </div>
  );
}

export function PosHeaderBadges({ simulateOffline, branch }: PosHeaderBadgesProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="flex flex-wrap items-center gap-2">
      {branch && (
        <Badge color="zinc">
          <MapPin className="size-3.5" />
          {t('page.branchBadge', { name: branch.name })}
        </Badge>
      )}
      <Badge color={simulateOffline ? 'amber' : 'emerald'}>
        {simulateOffline ? <WifiOff className="size-3.5" /> : <Wifi className="size-3.5" />}
        {simulateOffline ? t('page.offlineMode') : t('page.online')}
      </Badge>
    </div>
  );
}
