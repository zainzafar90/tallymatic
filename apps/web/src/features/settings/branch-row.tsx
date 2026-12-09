import { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { StatusBadge } from '../../components/ui/status-badge';
import type { BranchDto, BranchUpdateInput } from './branches.api';

export interface BranchRowProps {
  branch: BranchDto;
  isBusy: boolean;
  onUpdate: (payload: BranchUpdateInput) => Promise<boolean>;
}

export function BranchRow({ branch, isBusy, onUpdate }: BranchRowProps) {
  const { t } = useTranslation('settings');
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(branch.name);
  const [phone, setPhone] = useState(branch.phone ?? '');
  const [address, setAddress] = useState(branch.address ?? '');

  function startEdit() {
    setName(branch.name);
    setPhone(branch.phone ?? '');
    setAddress(branch.address ?? '');
    setIsEditing(true);
  }

  async function save() {
    if (await onUpdate({ name: name.trim(), phone: phone.trim(), address: address.trim() })) {
      setIsEditing(false);
    }
  }

  if (isEditing) {
    return (
      <div className="space-y-2 py-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input label={t('branches.name')} value={name} onChange={(e) => setName(e.target.value)} />
          <Input label={t('branches.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Input label={t('branches.address')} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div className="flex gap-1.5">
          <Button size="xs" disabled={name.trim().length < 2 || isBusy} onClick={() => void save()}>
            <Check className="size-3" /> {t('branches.save')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setIsEditing(false)}>
            <X className="size-3" />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono-num font-semibold text-zinc-900 dark:text-white">{branch.code}</span>
        <span className="text-zinc-700 dark:text-zinc-300">{branch.name}</span>
        {branch.phone && <span className="text-zinc-500">{branch.phone}</span>}
        {branch.address && <span className="text-zinc-500">{branch.address}</span>}
        {branch.isDefault && <Badge color="emerald">{t('business.default')}</Badge>}
        <StatusBadge status={branch.status} />
      </div>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="ghost" aria-label={t('branches.renameAria', { name: branch.name })} onClick={startEdit}>
          <Pencil className="size-3" />
        </Button>
        {!branch.isDefault && branch.status === 'active' && (
          <Button size="xs" variant="outline" disabled={isBusy} onClick={() => void onUpdate({ isDefault: true })}>
            {t('branches.setDefault')}
          </Button>
        )}
        {!branch.isDefault && (
          <Button
            size="xs"
            variant="outline"
            disabled={isBusy}
            onClick={() => void onUpdate({ status: branch.status === 'active' ? 'inactive' : 'active' })}
          >
            {branch.status === 'active' ? t('branches.archive') : t('branches.activate')}
          </Button>
        )}
      </div>
    </div>
  );
}
