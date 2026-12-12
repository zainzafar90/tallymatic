import { useTranslation } from 'react-i18next';
import { todayPktIsoDate } from '../../app/format-date';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';

export type MemberLockMode = 'none' | 'fixed_date' | 'rolling_days';

export interface MemberLockSectionProps {
  lockMode: MemberLockMode;
  fixedLockDate: string;
  rollingDays: string;
  onLockMode: (mode: MemberLockMode) => void;
  onFixedLockDate: (value: string) => void;
  onRollingDays: (value: string) => void;
}

export function MemberLockSection(props: MemberLockSectionProps) {
  const { t } = useTranslation('settings');
  const descriptions = {
    none: t('member.lock.none.description'),
    fixed_date: t('member.lock.fixed.description'),
    rolling_days: t('member.lock.rolling.description'),
  };

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-zinc-50 p-3.5 dark:border-white/10 dark:bg-white/5">
      <p className="text-xs font-semibold text-zinc-900 dark:text-white">{t('member.lock.title')}</p>
      <Select
        label={t('member.lock.rule')}
        value={props.lockMode}
        options={[
          { value: 'none', label: t('member.lock.none.label') },
          { value: 'fixed_date', label: t('member.lock.fixed.label') },
          { value: 'rolling_days', label: t('member.lock.rolling.label') },
        ]}
        onChange={(val) => props.onLockMode(val as MemberLockMode)}
      />
      <p className="text-xs text-zinc-600 dark:text-zinc-300">{descriptions[props.lockMode]}</p>
      {props.lockMode === 'fixed_date' && (
        <Input id="mem-lock-date" type="date" label={t('member.lock.dateLabel')} value={props.fixedLockDate} onChange={(e) => props.onFixedLockDate(e.target.value)} required />
      )}
      {props.lockMode === 'fixed_date' && props.fixedLockDate >= todayPktIsoDate() && (
        <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">{t('locks.includesToday')}</p>
      )}
      {props.lockMode === 'rolling_days' && (
        <Input id="mem-lock-days" type="number" min={0} max={3650} step={1} label={t('member.lock.daysLabel')} value={props.rollingDays} onChange={(e) => props.onRollingDays(e.target.value)} isMono required />
      )}
    </div>
  );
}

export interface MemberControlItem {
  id: 'hideCost' | 'lockPrice' | 'lockDiscount' | 'strictCredit';
  checked: boolean;
  set: (value: boolean) => void;
}

export interface MemberControlsSectionProps {
  items: MemberControlItem[];
  showActive: boolean;
  isActive: boolean;
  onActive: (value: boolean) => void;
}

export function MemberControlsSection({ items, showActive, isActive, onActive }: MemberControlsSectionProps) {
  const { t } = useTranslation('settings');

  return (
    <div className="space-y-2.5 rounded-xl border border-zinc-950/10 p-3.5 dark:border-white/10">
      <p className="text-xs font-semibold text-zinc-900 dark:text-white">{t('member.controls.title')}</p>
      {items.map((ctrl) => (
        <label key={ctrl.id} className="flex cursor-pointer items-start justify-between gap-3 py-1">
          <div>
            <p className="text-xs font-medium text-zinc-900 dark:text-white">{t(`member.controls.${ctrl.id}.title`)}</p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t(`member.controls.${ctrl.id}.desc`)}</p>
          </div>
          <input
            type="checkbox"
            checked={ctrl.checked}
            onChange={(e) => ctrl.set(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-emerald-600"
          />
        </label>
      ))}
      {showActive && (
        <label className="flex cursor-pointer items-start justify-between gap-3 border-t border-zinc-950/10 pt-2.5 dark:border-white/10">
          <div>
            <p className="text-xs font-medium text-zinc-900 dark:text-white">{t('member.controls.active.title')}</p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('member.controls.active.desc')}</p>
          </div>
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => onActive(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-emerald-600"
          />
        </label>
      )}
    </div>
  );
}
