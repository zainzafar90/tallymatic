import { useState, type FormEvent } from 'react';
import { Archive, Check, Pencil, RotateCcw, Star, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import type { PriceListDto } from './price-lists.api';
import { useUpdatePriceListMutation } from './price-lists.queries';

export interface PriceListHeaderCardProps {
  active: PriceListDto;
}

export function PriceListHeaderCard({ active }: PriceListHeaderCardProps) {
  const { t } = useTranslation(['inventory', 'common']);
  const updateMut = useUpdatePriceListMutation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');

  const editing = editingId === active.id;
  const isActive = active.status === 'active';

  function openEdit() {
    setNameDraft(active.name);
    setDescDraft(active.description ?? '');
    setEditingId(active.id);
  }

  async function applyUpdate(payload: {
    name?: string;
    description?: string | null;
    isDefault?: boolean;
    status?: 'active' | 'inactive';
  }) {
    try {
      await updateMut.mutateAsync({ id: active.id, payload });
      toast.success(t('priceLists.toast.updated'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleSaveMeta(e: FormEvent) {
    e.preventDefault();

    if (nameDraft.trim().length < 2) {
      return;
    }

    await applyUpdate({ name: nameDraft.trim(), description: descDraft.trim() || null });
    setEditingId(null);
  }

  if (editing) {
    return (
      <form
        onSubmit={(e) => void handleSaveMeta(e)}
        className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label={t('priceLists.create.name')}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            required
          />
          <Input
            label={t('priceLists.create.description')}
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" size="xs" variant="outline" onClick={() => setEditingId(null)}>
            <X className="size-3.5" /> {t('common:actions.cancel')}
          </Button>
          <Button type="submit" size="xs" variant="primary" disabled={updateMut.isPending}>
            <Check className="size-3.5" /> {t('common:actions.save')}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{active.name}</h3>
          {active.isDefault && <Badge color="emerald">{t('priceLists.actions.defaultBadge')}</Badge>}
          <Badge color={isActive ? 'zinc' : 'amber'}>
            {isActive ? t('common:status.active') : t('common:status.inactive')}
          </Badge>
        </div>
        {active.description && <p className="text-xs text-zinc-500">{active.description}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="xs" variant="outline" onClick={openEdit} disabled={updateMut.isPending}>
          <Pencil className="size-3.5" /> {t('priceLists.actions.rename')}
        </Button>
        {isActive && (
          <Button
            type="button"
            size="xs"
            variant={active.isDefault ? 'dark' : 'outline'}
            disabled={updateMut.isPending}
            onClick={() => void applyUpdate({ isDefault: !active.isDefault })}
          >
            <Star className="size-3.5" />
            {active.isDefault ? t('priceLists.actions.clearDefault') : t('priceLists.actions.setDefault')}
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={updateMut.isPending}
          onClick={() => void applyUpdate({ status: isActive ? 'inactive' : 'active' })}
        >
          {isActive ? <Archive className="size-3.5" /> : <RotateCcw className="size-3.5" />}
          {isActive ? t('priceLists.actions.archive') : t('priceLists.actions.activate')}
        </Button>
      </div>
    </div>
  );
}
