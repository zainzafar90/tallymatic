import { useState } from 'react';
import { Pencil, ShieldCheck, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { useDateFormat } from '../../components/ui/date-text';
import { formatDisplayDate } from '../../app/format-date';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { TableContainer } from '../../components/ui/table-container';
import type { GovernanceMemberDto } from '../governance/governance.api';
import { useGovernanceOverview } from '../governance/governance.queries';
import { useSessionQuery } from '../auth/auth.queries';
import { MemberAccessDrawer } from './member-access-drawer';
import { RolePermissionsEditor } from './role-permissions-editor';

type SettingsKey = ParseKeys<'settings'>;

function controlKeys(m: GovernanceMemberDto): SettingsKey[] {
  const keys: SettingsKey[] = [];

  if (m.hideCostAndMargin) {
    keys.push('users.controls.costsHidden');
  }

  if (m.fixedSaleRate) {
    keys.push('users.controls.pricesLocked');
  }

  if (m.fixedDiscount) {
    keys.push('users.controls.discountsLocked');
  }

  if (m.restrictAboveCreditLimit) {
    keys.push('users.controls.strictCredit');
  }

  return keys;
}

export function SettingsUsersRolesPanel() {
  const { t } = useTranslation(['settings', 'common']);
  const dateFormat = useDateFormat();
  const { data: session } = useSessionQuery();
  const query = useGovernanceOverview();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<GovernanceMemberDto | null>(null);
  const isOrgAdmin = Boolean(session?.isOrgAdmin || session?.actorRole === 'owner');

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('users.loading')} />;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
        {t('users.restricted')}
      </div>
    );
  }

  const data = query.data;

  function lockLabel(m: GovernanceMemberDto): string {
    if (m.lockMode === 'fixed_date' && m.fixedLockDate) {
      return t('users.lock.fixed', { date: formatDisplayDate(m.fixedLockDate, dateFormat) });
    }

    if (m.lockMode === 'rolling_days') {
      return t('users.lock.rolling', { count: m.rollingUnlockDays });
    }

    return t('users.lock.none');
  }

  function controlsLabel(m: GovernanceMemberDto): string {
    const keys = controlKeys(m);

    return keys.length > 0 ? keys.map((k) => t(k)).join(' · ') : t('users.controls.full');
  }

  function openAdd() {
    setEditingMember(null);
    setDrawerOpen(true);
  }

  function openEdit(member: GovernanceMemberDto) {
    setEditingMember(member);
    setDrawerOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
                {t('users.title', { count: data.members.length })}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('users.subtitle')}
              </p>
            </div>
          </div>
          {isOrgAdmin && (
            <Button size="sm" onClick={openAdd}>
              <UserPlus className="size-4" />
              <span>{t('users.add')}</span>
            </Button>
          )}
        </div>

        <TableContainer>
          <table className="w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 text-[11px] uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="py-2 ps-3 pe-1.5 text-start">{t('users.columns.member')}</th>
                <th className="px-1.5 py-2 text-start">{t('users.columns.role')}</th>
                <th className="px-1.5 py-2 text-start">{t('users.columns.dateLock')}</th>
                <th className="px-1.5 py-2 text-start">{t('users.columns.billingPrivacy')}</th>
                <th className="px-1.5 py-2 text-start">{t('common:fields.status')}</th>
                {isOrgAdmin && <th className="py-2 ps-1.5 pe-3 text-end">{t('users.columns.action')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.members.map((m) => (
                <tr key={m.policyId} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                  <td className="max-w-[148px] py-2 ps-3 pe-1.5">
                    <p className="truncate font-semibold text-zinc-950 dark:text-white" title={m.name}>
                      {m.name}
                    </p>
                    <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={m.email}>
                      {m.email}
                    </p>
                  </td>
                  <td className="max-w-[136px] px-1.5 py-2">
                    <Badge color={m.isOrgAdmin ? 'emerald' : 'zinc'} className="max-w-full whitespace-normal text-start leading-tight">{m.roleName}</Badge>
                  </td>
                  <td className="max-w-[108px] whitespace-normal px-1.5 py-2 font-mono-num leading-snug text-zinc-700 dark:text-zinc-300">
                    {lockLabel(m)}
                  </td>
                  <td className="max-w-[168px] whitespace-normal px-1.5 py-2 leading-snug text-zinc-600 dark:text-zinc-300">
                    {controlsLabel(m)}
                  </td>
                  <td className="px-1.5 py-2 whitespace-nowrap">
                    <Badge color={m.status === 'active' ? 'emerald' : 'zinc'}>
                      {m.status === 'active' ? t('common:status.active') : t('users.suspended')}
                    </Badge>
                  </td>
                  {isOrgAdmin && (
                    <td className="py-2 ps-1.5 pe-3 text-end whitespace-nowrap">
                      <Button size="xs" variant="outline" className="whitespace-nowrap" onClick={() => openEdit(m)}>
                        <Pencil className="size-3" />
                        <span>{t('users.editAccess')}</span>
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <RolePermissionsEditor data={data} canManage={isOrgAdmin} />

      <MemberAccessDrawer
        isOpen={drawerOpen}
        editing={editingMember}
        roles={data.roles}
        today={data.today}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
