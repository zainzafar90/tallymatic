import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns3, RotateCcw } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
import { Switch } from '../../components/ui/switch';
import { useViewPreference } from './use-view-preference';
import {
  MAX_COLUMN_WIDTH, MAX_VIEW_NAME, MIN_COLUMN_WIDTH, readColumns, type ColumnSetting, type ColumnSettings, type Register,
} from './view-preferences';

interface Column {
  key: string;
  label: string;
  align?: 'end';
  sortable?: boolean;
}

interface SortProps {
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
}

interface EditorProps {
  fields: Column[];
  visible: number;
  saved: ColumnSettings;
  onSave: (next: ColumnSettings) => boolean;
  disabled: boolean;
}

function ColumnEditor({ fields, visible, saved, onSave, disabled }: EditorProps) {
  const { t } = useTranslation(['ui', 'common']);
  const [draft, setDraft] = useState<ColumnSettings | null>(null);
  const empty = fields.every(field => draft?.[field.key]?.hidden);

  function change(key: string, patch: ColumnSetting) {
    setDraft(current => ({ ...current, [key]: { ...current?.[key], ...patch } }));
  }

  function submit(e: FormEvent) {
    e.preventDefault();

    if (draft && !empty && onSave(readColumns(draft))) {
      setDraft(null);
    }
  }

  return (
    <div className="flex justify-end">
      <Button size="xs" disabled={disabled} onClick={() => setDraft(saved)} aria-label={t('views.title')}>
        <Columns3 className="size-3.5" />
        {t('views.columns')}
        <span className="text-zinc-500 dark:text-zinc-400">{t('views.visible', { visible, total: fields.length })}</span>
      </Button>
      {draft && (
        <SheetDialog isOpen onClose={() => setDraft(null)} title={t('views.title')} subtitle={t('views.local')} size="md">
          <form onSubmit={submit} className="space-y-4">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('views.widthHint', { min: MIN_COLUMN_WIDTH, max: MAX_COLUMN_WIDTH })}</p>
            {fields.map(({ key, label }) => (
              <fieldset key={key} className="space-y-1.5">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-zinc-900 dark:text-white">
                  {label}
                  <Switch ariaLabel={t('views.show', { label })} checked={!draft[key]?.hidden} onChange={checked => change(key, { hidden: !checked })} />
                </label>
                {!draft[key]?.hidden && (
                  <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
                    <Input aria-label={t('views.label', { label })} placeholder={label} maxLength={MAX_VIEW_NAME}
                      value={draft[key]?.label ?? ''} onChange={e => change(key, { label: e.target.value })} />
                    <Input type="number" aria-label={t('views.width', { label })} placeholder={t('views.auto')} isMono
                      min={MIN_COLUMN_WIDTH} max={MAX_COLUMN_WIDTH} value={draft[key]?.width ?? ''}
                      onChange={e => change(key, { width: e.target.value ? e.target.valueAsNumber : undefined })} />
                  </div>
                )}
              </fieldset>
            ))}
            {empty && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{t('views.minimum')}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button size="sm" variant="ghost" className="me-auto" onClick={() => setDraft({})}>
                <RotateCcw className="size-3.5" /> {t('views.reset')}
              </Button>
              <Button size="sm" onClick={() => setDraft(null)}>{t('common:actions.cancel')}</Button>
              <Button size="sm" variant="primary" type="submit" disabled={empty}>{t('common:actions.save')}</Button>
            </div>
          </form>
        </SheetDialog>
      )}
    </div>
  );
}

export function useRegisterColumns(surface: Register, fields: Column[], { sortBy, sortDir, onSort }: SortProps) {
  const { value, save, ready } = useViewPreference(surface, readColumns);
  const settings = fields.every(field => value[field.key]?.hidden) ? {} : value;
  const visible = fields.filter(field => !settings[field.key]?.hidden);
  const fixed = visible.some(field => settings[field.key]?.width);
  const padding = surface === 'supplier-bills' ? 'px-3 py-2.5' : 'px-4 py-3';
  const minWidth = visible.reduce((width, field) => width + (settings[field.key]?.width ?? 156), 240);

  return {
    editor: <ColumnEditor fields={fields} saved={settings} visible={visible.length} onSave={save} disabled={!ready} />,
    hidden: (key: string) => Boolean(settings[key]?.hidden),
    span: visible.length + 1,
    wrap: fixed
      ? '[&_td:not(:last-child)]:whitespace-normal [&_td:not(:last-child)]:wrap-anywhere [&_td:not(:last-child)_*]:whitespace-normal [&_td:not(:last-child)_*]:max-w-full [&_td:not(:last-child)>div]:flex-wrap'
      : '',
    style: fixed ? { tableLayout: 'fixed' as const, minWidth, width: '100%' } : undefined,
    widths: fixed && (
      <colgroup>
        {visible.map(({ key }) => <col key={key} style={{ width: settings[key]?.width }} />)}
        <col style={{ width: visible.some(field => !settings[field.key]?.width) ? 240 : undefined }} />
      </colgroup>
    ),
    headers: visible.map(({ key, label, align, sortable }) => {
      const name = settings[key]?.label || label;
      const className = padding + ' whitespace-normal wrap-anywhere [&>button]:max-w-full';

      if (!onSort || sortable === false) {
        return <th key={key} className={className + (align === 'end' ? ' text-end' : ' text-start')}>{name}</th>;
      }

      return (
        <SortableHeader key={key} label={name} sortKey={key} activeSortBy={sortBy} activeSortDir={sortDir}
          align={align} className={className} onSort={onSort} />
      );
    }),
  };
}
