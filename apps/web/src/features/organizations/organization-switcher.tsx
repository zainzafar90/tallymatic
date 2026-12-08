import { useState, type FormEvent } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { BrandMark } from '../../components/ui/brand-mark';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useOnboardOrgMutation } from '../auth/auth.queries';
import { useSwitchOrganizationMutation, useUserOrganizationsQuery } from './organizations.queries';

export interface OrganizationSwitcherProps {
  orgName: string;
  subtitle?: string | null;
  compact?: boolean;
  onSwitched?: () => void;
}

export function OrganizationSwitcher({ orgName, subtitle, compact = false, onSwitched }: OrganizationSwitcherProps) {
  const { t } = useTranslation(['nav', 'common']);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [unitLabel, setUnitLabel] = useState('Business Unit');
  const orgsQuery = useUserOrganizationsQuery();
  const switchMut = useSwitchOrganizationMutation();
  const onboardMut = useOnboardOrgMutation();

  const orgs = orgsQuery.data?.organizations ?? [];

  async function handleSwitch(orgId: string, targetName: string) {
    try {
      await switchMut.mutateAsync(orgId);
      toast.success(t('orgs.switched', { name: targetName }));
      onSwitched?.();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();

    if (newName.trim().length < 2) {
      return;
    }

    try {
      const res = await onboardMut.mutateAsync({
        name: newName.trim(),
        businessUnitLabel: unitLabel.trim() || 'Business Unit',
      });

      setCreateOpen(false);
      setNewName('');
      toast.success(t('orgs.created', { name: res.organization.name }));
      onSwitched?.();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <>
      <Menu as="div" className="relative w-full min-w-0">
        <MenuButton className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1 text-start transition hover:bg-zinc-950/5 focus:outline-none dark:hover:bg-white/5">
          {!compact && <BrandMark className="size-8 shrink-0 shadow-xs" />}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm/5 font-semibold text-zinc-950 dark:text-white" title={orgName}>
              {orgName}
            </p>
            {subtitle && (
              <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{subtitle}</p>
            )}
          </div>
          <ChevronsUpDown className="size-3.5 shrink-0 text-zinc-400" />
        </MenuButton>

        <MenuItems
          anchor="bottom start"
          className="z-50 mt-1.5 w-64 rounded-xl border border-zinc-950/10 bg-white p-1.5 shadow-lg focus:outline-none dark:border-white/10 dark:bg-zinc-900"
        >
          <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            {t('orgs.heading')}
          </p>
          {orgs.map((org) => (
            <MenuItem key={org.id}>
              <button
                type="button"
                disabled={switchMut.isPending || org.isActive}
                onClick={() => void handleSwitch(org.id, org.name)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-start text-xs text-zinc-800 data-focus:bg-zinc-100 disabled:opacity-90 dark:text-zinc-200 dark:data-focus:bg-white/10"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold">{org.name}</p>
                  <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{org.roleName} · {org.baseCurrency}</p>
                </div>
                {org.isActive && <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />}
              </button>
            </MenuItem>
          ))}

          <div className="my-1 border-t border-zinc-950/10 dark:border-white/10" />

          <MenuItem>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs font-medium text-emerald-700 data-focus:bg-emerald-500/10 dark:text-emerald-400"
            >
              <Plus className="size-3.5" />
              <span>{t('orgs.createNew')}</span>
            </button>
          </MenuItem>
        </MenuItems>
      </Menu>

      <SheetDialog isOpen={createOpen} onClose={() => setCreateOpen(false)} title={t('orgs.modalTitle')} size="md">
        <form onSubmit={(e) => void handleCreateOrg(e)} className="space-y-4">
          <Input
            label={t('orgs.nameLabel')}
            placeholder={t('orgs.namePlaceholder')}
            value={newName}
            required
            onChange={(e) => setNewName(e.target.value)}
          />
          <Input
            label={t('orgs.divisionLabel')}
            value={unitLabel}
            onChange={(e) => setUnitLabel(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setCreateOpen(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={onboardMut.isPending}>
              {onboardMut.isPending ? t('common:states.saving') : t('orgs.createSubmit')}
            </Button>
          </div>
        </form>
      </SheetDialog>
    </>
  );
}
