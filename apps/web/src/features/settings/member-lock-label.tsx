import { useTranslation } from 'react-i18next';
import type { MemberLock } from '@tezaccount/shared';
import { formatDisplayDate } from '../../app/format-date';
import { useDateFormat } from '../../components/ui/date-text';

export function MemberLockLabel({ lock }: { lock: MemberLock | null }) {
  const { t } = useTranslation('settings');
  const format = useDateFormat();

  if (!lock || (lock.lockMode === 'fixed_date' && !lock.fixedLockDate)) {
    return t('locks.unknown');
  }

  if (lock.lockMode === 'fixed_date' && lock.fixedLockDate) {
    return t('users.lock.fixed', { date: formatDisplayDate(lock.fixedLockDate, format) });
  }

  if (lock.lockMode === 'rolling_days') {
    return t('users.lock.rolling', { count: lock.rollingUnlockDays });
  }

  return t('users.lock.none');
}
