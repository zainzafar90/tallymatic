import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { GovernanceMemberDto, GovernanceRoleDto } from '../governance/governance.api';
import { useGovernanceMutations } from '../governance/governance.queries';
import { lockSnapshot } from './member-locks.api';
import { MemberControlsSection, MemberLockSection, type MemberLockMode } from './member-access-sections';
import { apiErrorMessage } from '../../app/api-error-message';

export interface MemberAccessDrawerProps {
  isOpen: boolean;
  editing: GovernanceMemberDto | null;
  roles: GovernanceRoleDto[];
  today: string;
  onClose: () => void;
}

export function MemberAccessDrawer({ isOpen, editing, roles, today, onClose }: MemberAccessDrawerProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [roleId, setRoleId] = useState(roles[0]?.id ?? '');
  const [lockMode, setLockMode] = useState<MemberLockMode>('none');
  const [fixedLockDate, setFixedLockDate] = useState(today);
  const [rollingDays, setRollingDays] = useState('7');
  const [hideCost, setHideCost] = useState(false);
  const [lockPrice, setLockPrice] = useState(false);
  const [lockDiscount, setLockDiscount] = useState(false);
  const [strictCredit, setStrictCredit] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const { addMember, updatePolicy } = useGovernanceMutations();
  const isBusy = addMember.isPending || updatePolicy.isPending;
  const idleSubmitLabel = editing ? t('member.saveAccess') : t('member.addMember');
  const submitLabel = isBusy ? t('common:states.saving') : idleSubmitLabel;

  useEffect(() => {
    if (editing) {
      setName(editing.name);
      setEmail(editing.email);
      setRoleId(editing.roleId);
      setLockMode(editing.lockMode);
      setFixedLockDate(editing.fixedLockDate ?? today);
      setRollingDays(String(editing.lockMode === 'rolling_days' ? editing.rollingUnlockDays : 7));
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
        rollingUnlockDays: lockMode === 'rolling_days' ? Number(rollingDays) : 0,
        hideCostAndMargin: hideCost,
        fixedSaleRate: lockPrice,
        fixedDiscount: lockDiscount,
        restrictAboveCreditLimit: strictCredit,
      };

      if (editing) {
        await updatePolicy.mutateAsync({
          userId: editing.userId,
          payload: { ...common, expectedLock: lockSnapshot(editing), status: isActive ? 'active' : 'inactive' },
        });
        toast.success(t('member.updated', { name: editing.name }));
      } else {
        const res = await addMember.mutateAsync({
          name,
          email,
          initialPassword: initialPassword.trim() || undefined,
          ...common,
        });
        const temp = res.member?.temporaryPassword;

        toast.success(temp ? t('member.addedTemp', { name, password: temp }) : t('member.added', { name }));
      }

      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title={editing ? t('member.titleEdit', { name: editing.name }) : t('member.titleAdd')}
      subtitle={editing ? editing.email : t('member.subtitleAdd')}
      size="md"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {!editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input id="mem-name" label={t('member.fullName')} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('member.fullNamePlaceholder')} required />
              <Input id="mem-email" type="email" label={t('member.email')} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="bilal@shop.pk" required />
            </div>
            <Input
              id="mem-password"
              type="password"
              label={t('member.password')}
              value={initialPassword}
              onChange={(e) => setInitialPassword(e.target.value)}
              placeholder={t('member.passwordPlaceholder')}
              minLength={8}
            />
          </div>
        )}

        <Select
          label={t('member.assignedRole')}
          value={roleId}
          options={roles.map((r) => ({ value: r.id, label: r.name, description: r.description ?? undefined }))}
          onChange={setRoleId}
        />

        <MemberLockSection
          lockMode={lockMode}
          fixedLockDate={fixedLockDate}
          rollingDays={rollingDays}
          onLockMode={setLockMode}
          onFixedLockDate={setFixedLockDate}
          onRollingDays={setRollingDays}
        />

        <MemberControlsSection
          items={[
            { id: 'hideCost', checked: hideCost, set: setHideCost },
            { id: 'lockPrice', checked: lockPrice, set: setLockPrice },
            { id: 'lockDiscount', checked: lockDiscount, set: setLockDiscount },
            { id: 'strictCredit', checked: strictCredit, set: setStrictCredit },
          ]}
          showActive={Boolean(editing)}
          isActive={isActive}
          onActive={setIsActive}
        />

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={isBusy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
