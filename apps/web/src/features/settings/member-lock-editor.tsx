import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SetMemberLocks } from '@tezaccount/shared';
import { apiErrorMessage } from '../../app/api-error-message';
import { ApiHttpError } from '../../app/http-client';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { GovernanceMemberDto } from '../governance/governance.api';
import { MemberLockSection, type MemberLockMode } from './member-access-sections';
import { MemberLockLabel } from './member-lock-label';
import { lockSnapshot, useSetMemberLocks } from './member-locks.api';

interface Props {
  members: GovernanceMemberDto[];
  onClose: (clear: boolean) => void;
}

export function MemberLockEditor({ members, onClose }: Props) {
  const { t } = useTranslation(['settings', 'common']);
  const [mode, setMode] = useState<MemberLockMode>('fixed_date');
  const [date, setDate] = useState('');
  const [days, setDays] = useState('');
  const submitting = useRef(false);
  const update = useSetMemberLocks();
  const stale = update.error instanceof ApiHttpError && [404, 409].includes(update.error.status);
  const action = mode === 'none' ? t('locks.unlock') : t('locks.apply');
  const incomplete = (mode === 'fixed_date' && !date) || (mode === 'rolling_days' && !days);

  function close() {
    if (!submitting.current) {
      onClose(stale);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();

    if (incomplete || submitting.current || stale) {
      return;
    }

    let rule: SetMemberLocks['rule'] = { lockMode: 'none' };

    if (mode === 'fixed_date') {
      rule = { lockMode: mode, fixedLockDate: date };
    } else if (mode === 'rolling_days') {
      rule = { lockMode: mode, rollingUnlockDays: Number(days) };
    }

    submitting.current = true;
    update.mutate({ rule, members: members.map(lockSnapshot) }, {
      onError: () => {
        submitting.current = false;
      },
      onSuccess: ({ changed }) => {
        toast.success(changed ? t('locks.saved', { count: changed }) : t('locks.unchanged'));
        onClose(true);
      },
    });
  }

  return (
    <SheetDialog isOpen title={t('locks.edit', { count: members.length })} size="md" onClose={close}>
      <form className="space-y-4" onSubmit={submit}>
        <div className="max-h-48 divide-y divide-zinc-950/10 overflow-y-auto dark:divide-white/10">
          {members.map(member => (
            <div key={member.policyId} className="flex flex-wrap items-center justify-between gap-1 py-2 text-sm wrap-anywhere">
              <span><b>{member.name}</b><span className="block text-xs">{member.email}</span></span>
              <span className="text-xs"><MemberLockLabel lock={member} /></span>
            </div>
          ))}
        </div>
        <fieldset className="min-w-0" disabled={update.isPending || stale}>
          <MemberLockSection lockMode={mode} fixedLockDate={date} rollingDays={days}
            onLockMode={setMode} onFixedLockDate={setDate} onRollingDays={setDays} />
        </fieldset>
        {mode === 'rolling_days' && <p className="text-sm">{t('locks.rollingHelp')}</p>}
        {mode === 'none' && <p className="text-sm">{t('locks.unlockHelp')}</p>}
        {update.isError && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {stale ? t('locks.stale') : apiErrorMessage(update.error)}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={update.isPending}>
            {stale ? t('common:actions.close') : t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={incomplete || stale || update.isPending} variant={mode === 'none' ? 'danger' : 'primary'}>
            {update.isPending ? t('common:states.saving') : action}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
