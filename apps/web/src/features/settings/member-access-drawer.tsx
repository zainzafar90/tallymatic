import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { GovernanceMemberDto, GovernanceRoleDto } from '../governance/governance.api';
import { useGovernanceMutations } from '../governance/governance.queries';

export interface MemberAccessDrawerProps {
  isOpen: boolean;
  editing: GovernanceMemberDto | null;
  roles: GovernanceRoleDto[];
  today: string;
  onClose: () => void;
}

export function MemberAccessDrawer({ isOpen, editing, roles, today, onClose }: MemberAccessDrawerProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [roleId, setRoleId] = useState(roles[0]?.id ?? '');
  const [lockMode, setLockMode] = useState<'none' | 'fixed_date' | 'rolling_days'>('none');
  const [fixedLockDate, setFixedLockDate] = useState(today);
  const [rollingDays, setRollingDays] = useState('7');
  const [hideCost, setHideCost] = useState(false);
  const [lockPrice, setLockPrice] = useState(false);
  const [lockDiscount, setLockDiscount] = useState(false);
  const [strictCredit, setStrictCredit] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const { addMember, updatePolicy } = useGovernanceMutations();
  const isBusy = addMember.isPending || updatePolicy.isPending;
  const idleSubmitLabel = editing ? 'Save Access' : 'Add Member';
  const submitLabel = isBusy ? 'Saving...' : idleSubmitLabel;

  useEffect(() => {
    if (editing) {
      setName(editing.name);
      setEmail(editing.email);
      setRoleId(editing.roleId);
      setLockMode(editing.lockMode);
      setFixedLockDate(editing.fixedLockDate ?? today);
      setRollingDays(String(editing.rollingUnlockDays || 7));
      setHideCost(editing.hideCostAndMargin);
      setLockPrice(editing.fixedSaleRate);
      setLockDiscount(editing.fixedDiscount);
      setStrictCredit(editing.restrictAboveCreditLimit);
      setIsActive(editing.status === 'active');
    } else {
      setName('');
      setEmail('');
      setInitialPassword('');
      setRoleId(roles.find((r) => r.name.toLowerCase().includes('cashier'))?.id ?? roles[0]?.id ?? '');
      setLockMode('none');
      setFixedLockDate(today);
      setRollingDays('7');
      setHideCost(false);
      setLockPrice(false);
      setLockDiscount(false);
      setStrictCredit(false);
      setIsActive(true);
    }
  }, [editing, roles, today, isOpen]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      const common = {
        roleId,
        lockMode,
        fixedLockDate: lockMode === 'fixed_date' ? fixedLockDate : null,
        rollingUnlockDays: lockMode === 'rolling_days' ? Math.max(0, Number(rollingDays) || 0) : 0,
        hideCostAndMargin: hideCost,
        fixedSaleRate: lockPrice,
        fixedDiscount: lockDiscount,
        restrictAboveCreditLimit: strictCredit,
      };

      if (editing) {
        await updatePolicy.mutateAsync({
          userId: editing.userId,
          payload: { ...common, status: isActive ? 'active' : 'inactive' },
        });
        toast.success(`Updated access for ${editing.name}`);
      } else {
        const res = await addMember.mutateAsync({
          name,
          email,
          initialPassword: initialPassword.trim() || undefined,
          ...common,
        });
        const temp = res.member?.temporaryPassword;

        toast.success(temp ? `Added ${name}. Temp password: ${temp}` : `Added ${name} to your team`);
      }

      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title={editing ? `Edit Access — ${editing.name}` : 'Add Team Member'}
      subtitle={editing ? editing.email : 'Assign a role, accounting lock date, and billing controls.'}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {!editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input id="mem-name" label="Full Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bilal Ahmed" required />
              <Input id="mem-email" type="email" label="Email Address" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="bilal@shop.pk" required />
            </div>
            <Input
              id="mem-password"
              type="password"
              label="Initial Sign-In Password (min 8 chars, leave blank to auto-generate)"
              value={initialPassword}
              onChange={(e) => setInitialPassword(e.target.value)}
              placeholder="Set password for staff sign-in..."
              minLength={8}
            />
          </div>
        )}

        <Select
          label="Assigned Role"
          value={roleId}
          options={roles.map((r) => ({ value: r.id, label: r.name, description: r.description ?? undefined }))}
          onChange={setRoleId}
        />

        <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-zinc-50 p-3.5 dark:border-white/10 dark:bg-white/5">
          <p className="text-xs font-semibold text-zinc-900 dark:text-white">Accounting Date Lock</p>
          <Select
            label="Lock Rule"
            value={lockMode}
            options={[
              { value: 'none', label: 'No Date Lock', description: 'Can post entries for any open date' },
              { value: 'fixed_date', label: 'Lock Before Fixed Date', description: 'Blocks entries on or before a chosen date' },
              { value: 'rolling_days', label: 'Only Allow Last N Days', description: 'Staff can only edit recent days' },
            ]}
            onChange={(val) => setLockMode(val as 'none' | 'fixed_date' | 'rolling_days')}
          />
          {lockMode === 'fixed_date' && (
            <Input id="mem-lock-date" type="date" label="Lock Entries On or Before" value={fixedLockDate} onChange={(e) => setFixedLockDate(e.target.value)} required />
          )}
          {lockMode === 'rolling_days' && (
            <Input id="mem-lock-days" type="number" label="Allow Editing Last (Days)" value={rollingDays} onChange={(e) => setRollingDays(e.target.value)} isMono required />
          )}
        </div>

        <div className="space-y-2.5 rounded-xl border border-zinc-950/10 p-3.5 dark:border-white/10">
          <p className="text-xs font-semibold text-zinc-900 dark:text-white">Billing &amp; Privacy Controls</p>
          {[
            { checked: hideCost, set: setHideCost, title: 'Hide Purchase Costs & Profit Margins', desc: 'Hides cost prices, stock values, and profit reports' },
            { checked: lockPrice, set: setLockPrice, title: 'Lock Item Sale Prices', desc: 'Staff must use saved product or price-list rates' },
            { checked: lockDiscount, set: setLockDiscount, title: 'Lock Manual Discounts', desc: 'Prevents typing custom discounts on sales invoices' },
            { checked: strictCredit, set: setStrictCredit, title: 'Enforce Customer Credit Limits', desc: 'Prevents overriding a customer credit limit' },
          ].map((ctrl) => (
            <label key={ctrl.title} className="flex cursor-pointer items-start justify-between gap-3 py-1">
              <div>
                <p className="text-xs font-medium text-zinc-900 dark:text-white">{ctrl.title}</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{ctrl.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={ctrl.checked}
                onChange={(e) => ctrl.set(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-emerald-600"
              />
            </label>
          ))}
          {editing && (
            <label className="flex cursor-pointer items-start justify-between gap-3 border-t border-zinc-950/10 pt-2.5 dark:border-white/10">
              <div>
                <p className="text-xs font-medium text-zinc-900 dark:text-white">Account Active</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Turn off to suspend login access for this member</p>
              </div>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-emerald-600"
              />
            </label>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isBusy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
