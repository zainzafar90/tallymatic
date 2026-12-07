import { useState } from 'react';
import { Pencil, ShieldCheck, UserPlus } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import type { GovernanceMemberDto } from '../governance/governance.api';
import { useGovernanceOverview } from '../governance/governance.queries';
import { MemberAccessDrawer } from './member-access-drawer';
import { RolePermissionsEditor } from './role-permissions-editor';

function formatLockLabel(m: GovernanceMemberDto): string {
  if (m.lockMode === 'fixed_date' && m.fixedLockDate) {
    return `Locked up to ${m.fixedLockDate}`;
  }

  if (m.lockMode === 'rolling_days') {
    return `Last ${m.rollingUnlockDays} days only`;
  }

  return 'No Date Lock';
}

function summarizeControls(m: GovernanceMemberDto): string {
  const flags: string[] = [];

  if (m.hideCostAndMargin) {
    flags.push('Costs Hidden');
  }

  if (m.fixedSaleRate) {
    flags.push('Prices Locked');
  }

  if (m.fixedDiscount) {
    flags.push('Discounts Locked');
  }

  if (m.restrictAboveCreditLimit) {
    flags.push('Strict Credit Limit');
  }

  return flags.length > 0 ? flags.join(' · ') : 'Full Billing Access';
}

export function SettingsUsersRolesPanel() {
  const query = useGovernanceOverview();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<GovernanceMemberDto | null>(null);

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading team members and roles...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
        Only business owners and managers can manage team members and role permissions.
      </div>
    );
  }

  const data = query.data;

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
                Team Members ({data.members.length})
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Control who can sign in, which accounting dates they can edit, and whether costs or prices are locked.
              </p>
            </div>
          </div>
          <Button size="sm" onClick={openAdd}>
            <UserPlus className="size-4" />
            <span>Add Team Member</span>
          </Button>
        </div>

        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">Member</th>
                <th className="px-4 py-2.5 text-start">Role</th>
                <th className="px-4 py-2.5 text-start">Accounting Date Lock</th>
                <th className="px-4 py-2.5 text-start">Billing &amp; Privacy</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.members.map((m) => (
                <tr key={m.policyId} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                  <td className="px-4 py-2.5">
                    <p className="font-semibold text-zinc-950 dark:text-white">{m.name}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{m.email}</p>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge color={m.isOrgAdmin ? 'emerald' : 'zinc'}>{m.roleName}</Badge>
                  </td>
                  <td className="px-4 py-2.5 font-mono-num text-zinc-700 dark:text-zinc-300">
                    {formatLockLabel(m)}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-300">
                    {summarizeControls(m)}
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge color={m.status === 'active' ? 'emerald' : 'zinc'}>
                      {m.status === 'active' ? 'Active' : 'Suspended'}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <Button size="xs" variant="outline" onClick={() => openEdit(m)}>
                      <Pencil className="size-3" />
                      <span>Edit Access</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <RolePermissionsEditor data={data} />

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
