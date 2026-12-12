import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { Switch } from '../../components/ui/switch';
import { useViewPreference } from '../views/use-view-preference';
import { MAX_VIEW_NAME, readViews, visibleWidgets, WIDGETS, type DashboardView, type Widget } from '../views/view-preferences';

export function useDashboardViews(branchScoped: boolean) {
  const { value, save, ready, raw, key } = useViewPreference('dashboard', readViews);
  const active = value.views.find(view => view.id === value.active);

  const visible = visibleWidgets(active?.hidden ?? [], branchScoped);
  const shows = (widget: Widget) => visible.includes(widget);

  return { views: value.views, active, shows, save, ready, raw, scope: key, empty: visible.length === 0 };
}

type Views = ReturnType<typeof useDashboardViews>;

export function DashboardViews({ active, views, save, ready, empty, scope, raw }: Views) {
  const { t } = useTranslation(['dashboard', 'common', 'ui']);
  const [editing, setEditing] = useState<{ scope: string; raw: string | null; draft: DashboardView }>();
  const draft = editing?.scope === scope ? editing?.draft : undefined;
  const stale = raw !== editing?.raw;
  const [deleting, setDeleting] = useState(false);
  const defaults = t('views.all');
  const name = draft?.name.trim() ?? '';
  const names = [defaults, ...views.filter(view => view.id !== draft?.id).map(view => view.name)];
  const duplicate = names.some(other => name.toLowerCase() === other.toLowerCase());
  const noWidgets = draft?.hidden.length === WIDGETS.length;

  function start(draft: DashboardView) {
    setEditing({ scope, raw, draft });
    setDeleting(false);
  }

  function setDraft(draft: DashboardView) {
    if (editing) {
      setEditing({ ...editing, draft });
    }
  }

  function close() {
    setDeleting(false);
    setEditing(undefined);
  }

  function submit(event: FormEvent) {
    event.preventDefault();

    if (stale || !draft || !name || duplicate || noWidgets || deleting) {
      return;
    }

    const next = { ...draft, id: draft.id || crypto.randomUUID(), name };
    const updated = draft.id ? views.map(view => view.id === draft.id ? next : view) : [...views, next];

    if (save({ views: updated, active: next.id })) {
      close();
    }
  }

  function remove() {
    if (!stale && draft?.id && save({ views: views.filter(v => v.id !== draft.id), active: '' })) {
      close();
    }
  }

  function toggle(widget: Widget, enabled: boolean) {
    if (draft) {
      const hidden = enabled ? draft.hidden.filter(key => key !== widget) : [...draft.hidden, widget];

      setDraft({ ...draft, hidden });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <LayoutDashboard className="hidden size-4 text-zinc-500 sm:block" />
      <Select
        compact
        clearable={false}
        className="w-44 max-w-full"
        ariaLabel={t('views.select')}
        value={active?.id ?? ''}
        options={[{ value: '', label: defaults }, ...views.map(v => ({ value: v.id, label: v.name }))]}
        disabled={!ready}
        onChange={id => save({ views, active: id })}
      />
      {active && (
        <Button size="xs" onClick={() => start(active)}>
          <SlidersHorizontal className="size-3.5" /> {t('views.edit')}
        </Button>
      )}
      <Button size="xs" variant="ghost" disabled={!ready} onClick={() => start({ id: '', name: '', hidden: active?.hidden ?? [] })}>
        <Plus className="size-3.5" /> {t('views.add')}
      </Button>

      {empty && <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('views.branch')}</p>}

      {draft && (
        <SheetDialog isOpen onClose={close} title={draft.id ? t('views.edit') : t('views.add')} subtitle={t('ui:views.local')} size="lg">
          {stale && <p role="alert" className="mb-3 text-sm text-rose-700 dark:text-rose-300">{t('views.stale')}</p>}
          {deleting ? (
            <div className="space-y-5">
              <p className="break-words text-sm text-zinc-900 dark:text-white">{t('views.confirm', { name: draft.name })}</p>
              <div className="flex justify-end gap-2">
                <Button size="sm" onClick={() => setDeleting(false)}>{t('common:actions.cancel')}</Button>
                <Button size="sm" variant="danger" disabled={stale} onClick={remove}>{t('views.delete')}</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Input label={t('views.name')} placeholder={t('views.placeholder')} maxLength={MAX_VIEW_NAME} value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })} required />
              {duplicate && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{t('views.duplicate')}</p>}
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="mb-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  {t('views.widgets', { visible: WIDGETS.length - draft.hidden.length, total: WIDGETS.length })}
                </legend>
                {WIDGETS.map(widget => {
                  const label = widget === 'summary' ? t('views.summary') : t(`${widget}.title`);

                  return (
                    <label key={widget} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3 py-2.5 text-xs text-zinc-900 dark:border-white/10 dark:text-white">
                      {label}
                      <Switch checked={!draft.hidden.includes(widget)} ariaLabel={label} onChange={enabled => toggle(widget, enabled)} />
                    </label>
                  );
                })}
              </fieldset>
              {noWidgets && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{t('views.minimum')}</p>}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {draft.id && (
                  <Button size="sm" variant="dangerOutline" className="me-auto" onClick={() => setDeleting(true)}>
                    <Trash2 className="size-3.5" /> {t('views.delete')}
                  </Button>
                )}
                <Button size="sm" onClick={close}>{t('common:actions.cancel')}</Button>
                <Button size="sm" type="submit" variant="primary" disabled={stale || !name || duplicate || noWidgets}>{t('common:actions.save')}</Button>
              </div>
            </form>
          )}
        </SheetDialog>
      )}
    </div>
  );
}
