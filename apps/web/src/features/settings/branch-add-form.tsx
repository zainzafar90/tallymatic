import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useCreateBranchMutation } from './branches.api';

export function BranchAddForm() {
  const { t } = useTranslation(['settings', 'common']);
  const createMut = useCreateBranchMutation();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      await createMut.mutateAsync({ code: code.trim().toUpperCase(), name: name.trim(), phone: phone.trim(), address: address.trim(), isDefault });
      toast.success(t('branches.addedWithStock', { name: name.trim() }));
      setCode('');
      setName('');
      setPhone('');
      setAddress('');
      setIsDefault(false);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-6">
      <div className="sm:col-span-2">
        <Input label={t('common:fields.code')} value={code} onChange={(e) => setCode(e.target.value)} placeholder="HRL" required />
      </div>
      <div className="sm:col-span-4">
        <Input label={t('branches.name')} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('branches.namePlaceholder')} required />
      </div>
      <div className="sm:col-span-2">
        <Input label={t('branches.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="sm:col-span-4">
        <Input label={t('branches.address')} value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="size-4 accent-emerald-600" />
          <span>{t('business.default')}</span>
        </label>
        <Button type="submit" size="sm" variant="outline" disabled={createMut.isPending}>
          <Plus className="size-3.5" /> {t('branches.add')}
        </Button>
        <span className="text-xs text-zinc-500">{t('branches.stockNote')}</span>
      </div>
    </form>
  );
}
