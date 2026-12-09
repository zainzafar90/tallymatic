import { MapPin, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BranchOption } from '../../app/active-branch';
import { Badge } from '../../components/ui/badge';
import { Select } from '../../components/ui/select';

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
